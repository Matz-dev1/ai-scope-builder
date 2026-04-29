-- 0003_storage_rls.sql — RLS policies for the workspace-files Storage bucket.
--
-- The bucket itself was created via the dashboard (it's metadata in
-- storage.buckets, not something we want to manage from migrations on a
-- live project — bucket creation is idempotent in dev and one-shot in prod).
--
-- File path convention: <workspace_id>/<file_id>.<ext>
--   storage.foldername(name) returns the path split on '/' as a text[].
--   storage.foldername('abc-uuid/file-uuid.png')[1] = 'abc-uuid'.
-- We cast that first segment to uuid and check ownership via is_owner().

-- ============================================================================
-- POLICIES on storage.objects
-- One row per uploaded file. Default-deny — these explicit policies are the
-- only way authenticated users can read or write within the bucket.
-- ============================================================================

-- Read: only the workspace owner can list/download files in their workspace.
create policy "workspace-files: owner read"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'workspace-files'
    and public.is_owner(((storage.foldername(name))[1])::uuid)
  );

-- Insert: only the workspace owner can upload, and only to a path whose
-- first segment matches a workspace they own.
create policy "workspace-files: owner insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'workspace-files'
    and public.is_owner(((storage.foldername(name))[1])::uuid)
  );

-- Update: rare (renames / moves), but if it happens it must stay scoped to
-- the same workspace.
create policy "workspace-files: owner update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'workspace-files'
    and public.is_owner(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'workspace-files'
    and public.is_owner(((storage.foldername(name))[1])::uuid)
  );

-- Delete: only the workspace owner can remove files.
create policy "workspace-files: owner delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'workspace-files'
    and public.is_owner(((storage.foldername(name))[1])::uuid)
  );

-- ============================================================================
-- NOTE: invited clients
-- Phase 3 (0004_client_layer.sql) introduces public.has_workspace_access(ws)
-- which returns true for both owners AND clients with a valid invitation.
-- At that point we'll DROP these owner-only policies and replace them with
-- access-aware versions so clients can also upload reference images.
-- ============================================================================
