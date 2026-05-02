-- Fix start_ai_turn: the shared-scope authz fall-through references
-- `i.is_active`, but that's a computed column returned by the
-- invitation_by_token RPC — NOT a real column on `invitations`. The
-- table's actual liveness check is `revoked_at IS NULL AND
-- expires_at > now()`. With the broken predicate, every send through
-- the AI Edge Function blew up with `column i.is_active does not
-- exist` after the perms migration tightened RLS such that the
-- service-role caller's auth.uid() resolves to NULL inside the RPC,
-- forcing it down the invitation fall-through branch.
--
-- We just CREATE OR REPLACE the function with the corrected predicate;
-- signature and behavior are otherwise unchanged.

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
  v_author uuid;
  v_user_id uuid := gen_random_uuid();
  v_assistant_id uuid := gen_random_uuid();
BEGIN
  v_author := COALESCE(p_author_id, auth.uid());
  IF v_author IS NULL THEN
    RAISE EXCEPTION 'start_ai_turn: no author (auth.uid() is null and p_author_id not provided)';
  END IF;

  IF p_scope NOT IN ('shared', 'private') THEN
    RAISE EXCEPTION 'start_ai_turn: invalid scope %', p_scope;
  END IF;

  IF p_scope = 'private' THEN
    IF NOT public.is_owner(p_workspace_id) AND
       NOT EXISTS (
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
    IF NOT public.has_workspace_access(p_workspace_id) AND
       NOT EXISTS (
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
