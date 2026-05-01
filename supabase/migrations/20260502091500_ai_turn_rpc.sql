-- start_ai_turn — atomic insert of (user message, pending assistant
-- placeholder) for the AI co-pilot.
--
-- Background: the `ai` Edge Function used to do these as two
-- sequential INSERTs against the service-role client. If the second
-- one failed (transient DB error, RLS hiccup, network blip between
-- the function and the DB), the user message stayed committed with
-- no answer ever coming. This RPC wraps both inserts in a single
-- function body so they share an implicit transaction — either both
-- land or neither does.
--
-- The function is SECURITY DEFINER and explicitly checks workspace
-- access via has_workspace_access (shared) / is_owner (private) so
-- callers can use either an authenticated JWT (auth.uid() resolves
-- to the user) or the service role (caller passes p_author_id).
-- Service-role callers MUST pass p_author_id; authenticated callers
-- can omit it and we'll use auth.uid().
--
-- Returns both new ids so the Edge Function knows which row to
-- update later with the Gemini response.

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
  -- Resolve author: explicit param wins (service-role path), else auth.uid().
  v_author := COALESCE(p_author_id, auth.uid());
  IF v_author IS NULL THEN
    RAISE EXCEPTION 'start_ai_turn: no author (auth.uid() is null and p_author_id not provided)';
  END IF;

  IF p_scope NOT IN ('shared', 'private') THEN
    RAISE EXCEPTION 'start_ai_turn: invalid scope %', p_scope;
  END IF;

  -- Authz: shared requires workspace access (owner OR invited);
  -- private requires owner. We re-check here even though the Edge
  -- Function does too — defense in depth, since the function can
  -- be called by anything with execute privilege.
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
    -- shared
    IF NOT public.has_workspace_access(p_workspace_id) AND
       NOT EXISTS (
         SELECT 1 FROM public.workspaces w
         WHERE w.id = p_workspace_id AND w.owner_id = v_author
       ) AND
       NOT EXISTS (
         SELECT 1 FROM public.invitations i
         WHERE i.workspace_id = p_workspace_id
           AND i.is_active = true
           AND lower(i.email) = lower((SELECT email FROM auth.users WHERE id = v_author))
       )
    THEN
      RAISE EXCEPTION 'start_ai_turn: no workspace access';
    END IF;
  END IF;

  -- Atomic pair: both succeed or function aborts and rolls back.
  INSERT INTO public.ai_messages (id, workspace_id, scope, role, author_id, content, status)
  VALUES (v_user_id, p_workspace_id, p_scope, 'user', v_author, p_user_content, 'complete');

  INSERT INTO public.ai_messages (id, workspace_id, scope, role, author_id, content, status)
  VALUES (v_assistant_id, p_workspace_id, p_scope, 'assistant', NULL, '', 'pending');

  RETURN QUERY SELECT v_user_id, v_assistant_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.start_ai_turn(uuid, text, text, uuid)
  TO authenticated, service_role;
