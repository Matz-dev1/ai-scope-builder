-- Security fix: start_ai_turn must NOT trust p_author_id from
-- authenticated callers.
--
-- Previous behavior:
--   v_author := COALESCE(p_author_id, auth.uid());
-- Any logged-in user could call the RPC directly via supabase-js with
-- p_author_id = '<some other user uuid>' and the function would happily
-- impersonate them — writing AI thread messages under that user's
-- name and attributing them in the UI. The downstream RLS check
-- (workspace access) was satisfied by the attacker's own membership,
-- so the attacker could ghostwrite as any user who shares any
-- workspace with them.
--
-- New behavior:
--   When auth.uid() is non-null (= JWT-authenticated client call),
--   it ALWAYS wins and p_author_id is ignored.
--   When auth.uid() is null (= service-role / no-JWT call from a
--   trusted Edge Function), p_author_id is used as before.
-- This preserves the Edge Function's ability to act on behalf of a
-- user it has already authenticated server-side, while closing the
-- impersonation hole for direct client RPC calls.

CREATE OR REPLACE FUNCTION public.start_ai_turn(
  p_workspace_id uuid,
  p_scope text,
  p_user_content text,
  p_author_id uuid DEFAULT NULL
)
RETURNS TABLE (user_message_id uuid, assistant_message_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_author uuid;
  v_user_id uuid := gen_random_uuid();
  v_assistant_id uuid := gen_random_uuid();
BEGIN
  -- Trust auth.uid() over p_author_id when available. Only fall back
  -- to p_author_id for trusted server callers (service-role JWT or
  -- no JWT), where auth.uid() resolves to NULL.
  IF v_caller IS NOT NULL THEN
    v_author := v_caller;
  ELSE
    v_author := p_author_id;
  END IF;

  IF v_author IS NULL THEN
    RAISE EXCEPTION 'start_ai_turn: no author (auth.uid() is null and p_author_id not provided)';
  END IF;

  IF p_scope NOT IN ('shared', 'private') THEN
    RAISE EXCEPTION 'start_ai_turn: invalid scope %', p_scope;
  END IF;

  IF p_scope = 'private' THEN
    IF NOT EXISTS (
         SELECT 1 FROM public.workspaces w
         WHERE w.id = p_workspace_id AND w.owner_id = v_author
       )
    THEN
      RAISE EXCEPTION 'start_ai_turn: private scope requires workspace owner';
    END IF;
  ELSE
    -- shared. Owner-by-row OR member-by-row OR active-invitation-by-email.
    -- "Active" = not revoked AND not expired (matches the rest of the
    -- codebase; `is_active` was a computed column on a different RPC,
    -- never a real column on invitations).
    IF NOT EXISTS (
         SELECT 1 FROM public.workspaces w
         WHERE w.id = p_workspace_id AND w.owner_id = v_author
       ) AND
       NOT EXISTS (
         SELECT 1 FROM public.workspace_members m
         WHERE m.workspace_id = p_workspace_id AND m.user_id = v_author
       ) AND
       NOT EXISTS (
         SELECT 1 FROM public.invitations i
         WHERE i.workspace_id = p_workspace_id
           AND i.revoked_at IS NULL
           AND i.expires_at > now()
           AND lower(i.email) = lower((SELECT email FROM auth.users WHERE id = v_author))
       )
    THEN
      RAISE EXCEPTION 'start_ai_turn: no workspace access';
    END IF;
  END IF;

  INSERT INTO public.ai_messages (id, workspace_id, scope, role, author_id, content, status)
  VALUES (v_user_id, p_workspace_id, p_scope, 'user', v_author, p_user_content, 'complete');

  INSERT INTO public.ai_messages (id, workspace_id, scope, role, author_id, content, status)
  VALUES (v_assistant_id, p_workspace_id, p_scope, 'assistant', NULL, '', 'pending');

  RETURN QUERY SELECT v_user_id, v_assistant_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.start_ai_turn(uuid, text, text, uuid)
  TO authenticated, service_role;
