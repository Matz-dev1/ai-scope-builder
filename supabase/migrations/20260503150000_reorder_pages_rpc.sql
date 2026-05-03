-- Atomic page reorder RPC.
--
-- Previous client-side approach issued N parallel UPDATEs via
-- supabase-js + Promise.all. If any one update failed mid-batch
-- (RLS quirk, transient network blip, conflicting realtime
-- write), the others had already committed → DB ended up in a
-- half-reordered state and the next realtime tick broadcast the
-- inconsistent positions to every other client.
--
-- This RPC takes the full ordered id list and writes all positions
-- in a single transaction. Either every position update commits
-- or none do. Authorization is enforced by re-asserting can_edit
-- on every affected page's workspace before any write.
--
-- Param shape: arrays paired by index (id_arr[i] gets position i,
-- 0-indexed). Two parallel arrays rather than a JSON object array
-- because supabase-js JSON marshalling for arrays-of-rows is
-- lossier and harder to debug than two `uuid[]` / `int[]`.

CREATE OR REPLACE FUNCTION public.reorder_pages(
  p_workspace_id uuid,
  p_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_id uuid;
  v_pos int;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'reorder_pages: not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Authz: caller must be able to edit this workspace. can_edit
  -- already covers owner + editor; commenters and viewers are
  -- rejected here rather than relying on the per-row UPDATE policy
  -- so we fail-fast with a clear error before any writes happen.
  IF NOT public.can_edit(p_workspace_id) THEN
    RAISE EXCEPTION 'reorder_pages: insufficient permissions for this workspace' USING ERRCODE = '42501';
  END IF;

  -- Empty array → nothing to do. PostgreSQL's `FOR 0 .. NULL LOOP`
  -- silently no-ops, but an explicit early-return is clearer and
  -- avoids the array_length(NULL) ambiguity in the loop bound below.
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  -- Reject duplicate ids. Without this, [A, B, A] would assign
  -- position=0 to A, then position=1 to B, then position=2 to A
  -- (last write wins) — leaving no row at position=0 and B at the
  -- wrong slot. Surfacing as an error catches caller bugs early.
  IF array_length(p_ids, 1) <> (SELECT count(DISTINCT x) FROM unnest(p_ids) AS x) THEN
    RAISE EXCEPTION 'reorder_pages: duplicate ids in p_ids';
  END IF;

  -- Verify every id belongs to the named workspace. Defends against
  -- a caller passing ids from another workspace they happen to also
  -- have edit access to — without this check those rows would be
  -- updated, leaking the order of unrelated pages into the named
  -- workspace's reorder broadcast.
  IF EXISTS (
    SELECT 1 FROM unnest(p_ids) AS req_id
    LEFT JOIN public.pages p ON p.id = req_id
    WHERE p.id IS NULL OR p.workspace_id <> p_workspace_id
  ) THEN
    RAISE EXCEPTION 'reorder_pages: one or more page ids do not belong to this workspace';
  END IF;

  -- Apply positions atomically. PL/pgSQL function bodies run inside
  -- the calling transaction; if any UPDATE raises, every prior
  -- UPDATE in this loop rolls back together.
  FOR v_pos IN 0 .. array_length(p_ids, 1) - 1 LOOP
    v_id := p_ids[v_pos + 1];
    UPDATE public.pages SET position = v_pos WHERE id = v_id;
  END LOOP;
END;
$$;

GRANT EXECUTE ON FUNCTION public.reorder_pages(uuid, uuid[])
  TO authenticated, service_role;
