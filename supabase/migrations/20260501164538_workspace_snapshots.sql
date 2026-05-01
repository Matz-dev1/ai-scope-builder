-- Workspace snapshots — Phase 4 / preview-as-snapshot pivot.
--
-- A snapshot is a saved screenshot of a URL at a point in time,
-- stored in the workspace-files Storage bucket. The PreviewSection
-- pivots from iframing the live URL to rendering snapshots; pins
-- anchor to a specific snapshot's pixel grid (stable forever)
-- instead of a live iframe (which shifts as the page renders or
-- the user navigates).
--
-- Capture pipeline:
--   1. Client calls the `capture` Edge Function with { workspaceId,
--      url, title }. The function inserts a row with status='pending'
--      so the UI shows a loading state immediately.
--   2. Function runs the browser (or falls back to a screenshot
--      service), uploads PNG to <wsId>/snapshots/<id>.png, then
--      flips status to 'ready' with image_width/height set.
--   3. Realtime broadcasts the update; UI re-renders with the
--      ready snapshot.
--
-- preview_pins.snapshot_id (added below) lets new pins anchor to
-- snapshots. Existing URL-anchored pins (snapshot_id NULL) keep
-- working as legacy live-iframe pins until we either migrate them
-- onto snapshots or quietly retire them.

CREATE TABLE public.workspace_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  url text NOT NULL,
  title text,
  -- Path inside the workspace-files Storage bucket.
  -- Convention: <workspace_id>/snapshots/<id>.png
  storage_path text NOT NULL,
  -- Viewport we asked the browser to render at. Defaults to a
  -- desktop-ish 1280x800; future commits can add tablet/mobile.
  viewport_width integer NOT NULL DEFAULT 1280,
  viewport_height integer NOT NULL DEFAULT 800,
  -- Actual pixel dimensions of the captured PNG (full page may be
  -- taller than viewport_height). Filled in by the Edge Function
  -- once capture completes; pins use these to coordinate pct ↔ px.
  image_width integer,
  image_height integer,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ready', 'failed')),
  -- Populated when status='failed' so the UI can show a usable
  -- error message instead of just spinning forever.
  error text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workspace_snapshots_workspace_idx
  ON public.workspace_snapshots (workspace_id, created_at);

ALTER TABLE public.workspace_snapshots ENABLE ROW LEVEL SECURITY;

-- Read: anyone with workspace access (owner + active client invites).
-- Clients need to see snapshots to leave pins on them.
CREATE POLICY "workspace_snapshots: read by access" ON public.workspace_snapshots
  FOR SELECT USING (public.has_workspace_access(workspace_id));

-- Insert: owner only. Clients comment but don't capture new pages.
-- The Edge Function uses the service role to bypass this when it
-- writes its own row, but the client-side capture trigger goes
-- through the `capture` function with the user's JWT, which then
-- writes via service_role on their behalf.
CREATE POLICY "workspace_snapshots: insert by owner" ON public.workspace_snapshots
  FOR INSERT WITH CHECK (public.is_owner(workspace_id));

-- Update: owner only (e.g. retitle).
CREATE POLICY "workspace_snapshots: update by owner" ON public.workspace_snapshots
  FOR UPDATE
  USING (public.is_owner(workspace_id))
  WITH CHECK (public.is_owner(workspace_id));

-- Delete: owner only.
CREATE POLICY "workspace_snapshots: delete by owner" ON public.workspace_snapshots
  FOR DELETE USING (public.is_owner(workspace_id));

-- Auto-expose is OFF on this project; explicit grants required.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_snapshots TO authenticated;
GRANT ALL ON public.workspace_snapshots TO service_role;

-- Add to realtime publication so capture status flips and new
-- snapshots propagate to all open tabs.
ALTER PUBLICATION supabase_realtime ADD TABLE public.workspace_snapshots;

-- Pin extension: link to a snapshot. Existing URL-anchored pins
-- keep working with snapshot_id = NULL; new snapshot-anchored
-- pins set this and use the snapshot's pixel grid.
ALTER TABLE public.preview_pins
  ADD COLUMN snapshot_id uuid REFERENCES public.workspace_snapshots(id) ON DELETE CASCADE;

CREATE INDEX preview_pins_snapshot_idx
  ON public.preview_pins (snapshot_id)
  WHERE snapshot_id IS NOT NULL;
