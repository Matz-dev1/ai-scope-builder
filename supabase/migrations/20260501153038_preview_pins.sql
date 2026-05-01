-- Preview pins.
--
-- A "pin" is a coordinate-anchored marker on the workspace's staging
-- iframe. Clients (and the freelancer) leave pins to start a comment
-- thread tied to a specific spot on the page — BugHerd / Pastel-style
-- annotation. Comments use the existing public.comments table with
-- parent_type = 'pin', parent_id = preview_pins.id (the schema has
-- accepted that branch since the comments table was created).
--
-- Coordinates are stored as percentages of the iframe viewport so
-- pins survive viewport resizes. The `url` column captures which
-- staging URL the pin was placed against — useful when the freelancer
-- swaps URLs partway through (we hide pins from a different URL by
-- default in the UI).

CREATE TABLE public.preview_pins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  url text NOT NULL,
  x_pct numeric(6, 3) NOT NULL CHECK (x_pct >= 0 AND x_pct <= 100),
  y_pct numeric(6, 3) NOT NULL CHECK (y_pct >= 0 AND y_pct <= 100),
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX preview_pins_workspace_idx ON public.preview_pins (workspace_id, created_at);

ALTER TABLE public.preview_pins ENABLE ROW LEVEL SECURITY;

-- Read: anyone with workspace access (owner + active client invitations).
CREATE POLICY "preview_pins: read by access" ON public.preview_pins FOR SELECT
  USING (public.has_workspace_access(workspace_id));

-- Insert: anyone with workspace access. Author must match auth.uid()
-- (or be null in some edge cases — kept open for now since the
-- frontend always sets it from auth.getUser()).
CREATE POLICY "preview_pins: insert by access" ON public.preview_pins FOR INSERT
  WITH CHECK (
    public.has_workspace_access(workspace_id)
    AND (created_by = auth.uid() OR created_by IS NULL)
  );

-- Update: owner OR the user who created the pin (for resolved toggle).
-- Clients can resolve their own pins; the owner can resolve any.
CREATE POLICY "preview_pins: update self or owner" ON public.preview_pins FOR UPDATE
  USING (
    public.is_owner(workspace_id)
    OR created_by = auth.uid()
  )
  WITH CHECK (
    public.is_owner(workspace_id)
    OR created_by = auth.uid()
  );

-- Delete: owner only. Clients can't delete pins outright (resolving
-- is the right move) — keeps audit trail intact.
CREATE POLICY "preview_pins: delete by owner" ON public.preview_pins FOR DELETE
  USING (public.is_owner(workspace_id));

-- Grants. Auto-expose is OFF on this project; tables need explicit
-- grants to authenticated and service_role.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.preview_pins TO authenticated;
GRANT ALL ON public.preview_pins TO service_role;

-- Add to the realtime publication so owner ↔ client tabs sync pins
-- live (drop a pin in one tab, see it pop up in the other).
ALTER PUBLICATION supabase_realtime ADD TABLE public.preview_pins;
