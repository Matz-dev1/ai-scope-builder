-- AI co-pilot — Phase 4. Per-workspace chat thread with two scopes:
--
--  shared  — both freelancer (owner) and client (active invitee)
--            can read and post. Useful for collaborative planning.
--  private — owner-only. Useful for the freelancer's own scratchpad
--            without the client seeing.
--
-- One scope per workspace, no formal "thread" entity. Messages are
-- ordered by created_at and grouped client-side by (workspace_id,
-- scope). Per-thread message history is the audit trail.
--
-- All inserts go through the `ai` Edge Function which uses the
-- service role to write rows on the user's behalf. The function
-- inserts the user message immediately, then a 'pending' assistant
-- placeholder, then updates the placeholder once OpenAI responds.
-- Realtime carries each transition to all open tabs.
--
-- No INSERT/UPDATE/DELETE policies for authenticated — RLS denies
-- those by default and the function bypasses RLS via service_role.
-- This keeps the trust boundary clean: the only path from a user's
-- intent to a row in the DB is through the Edge Function, which
-- gets to validate workspace access + scope before writing.

CREATE TABLE public.ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('shared', 'private')),
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  -- author of user messages; NULL for assistant rows.
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  content text NOT NULL,
  -- pending → streaming → complete | failed. v1 skips streaming so
  -- the assistant placeholder goes pending → complete in one update.
  status text NOT NULL DEFAULT 'complete'
    CHECK (status IN ('pending', 'streaming', 'complete', 'failed')),
  -- populated when status='failed' so the UI can show a usable
  -- error string instead of just a stuck spinner.
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ai_messages_thread_idx
  ON public.ai_messages (workspace_id, scope, created_at);

ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;

-- Read shared messages: anyone with workspace access (owner +
-- active client invitations).
CREATE POLICY "ai_messages: read shared by access" ON public.ai_messages
  FOR SELECT USING (scope = 'shared' AND public.has_workspace_access(workspace_id));

-- Read private messages: owner only. Clients can't see them.
CREATE POLICY "ai_messages: read private by owner" ON public.ai_messages
  FOR SELECT USING (scope = 'private' AND public.is_owner(workspace_id));

-- Insert/update/delete: service role only (Edge Function). No
-- policy granted to authenticated; RLS denies by default.

GRANT SELECT ON public.ai_messages TO authenticated;
GRANT ALL ON public.ai_messages TO service_role;

-- Realtime so 'pending' → 'complete' transitions propagate to the
-- UI in <2s, and second-tab views stay in sync.
ALTER PUBLICATION supabase_realtime ADD TABLE public.ai_messages;
