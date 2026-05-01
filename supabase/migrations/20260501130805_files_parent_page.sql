-- Allow page-scoped files.
--
-- Pages can now embed images, and we want the same upload pipeline
-- the task attachments use (RLS-gated workspace bucket, signed URLs,
-- realtime). The CHECK constraint on files.parent_type was scoped to
-- ('task', 'pin', 'ai_message') in 20260430104242 — extend it to
-- include 'page' so an image inserted in a page editor can attach
-- itself to its host page.

ALTER TABLE public.files DROP CONSTRAINT IF EXISTS files_parent_type_check;

ALTER TABLE public.files
  ADD CONSTRAINT files_parent_type_check
  CHECK (parent_type IN ('task', 'pin', 'ai_message', 'page'));

COMMENT ON COLUMN public.files.parent_type IS
  'One of: task, pin, ai_message, page. NULL = workspace-level file.';
