-- 0004_files_parent.sql — Phase 2 §4.8: per-task file attachments.
--
-- The files table from 0002 was workspace-scoped only. Adding
-- parent_type / parent_id (mirroring the comments table) lets a file
-- attach to a specific task. Both nullable: NULL parent = a workspace-
-- level file (e.g. uploaded to a future "Files" page), non-null = an
-- attachment under the referenced task / pin / ai_message.
--
-- No FK on parent_id because it's polymorphic. App code must clean up
-- orphans (or a future scheduled job will).

alter table public.files
  add column parent_type text check (parent_type in ('task', 'pin', 'ai_message')),
  add column parent_id   uuid;

create index files_parent_idx on public.files (parent_type, parent_id);

comment on column public.files.parent_type is
  'Polymorphic parent kind. NULL = workspace-level file, ''task'' / ''pin'' / ''ai_message'' = attached to that record.';
comment on column public.files.parent_id is
  'ID of the parent record (task.id, preview_pin.id, or ai_message.id). NULL when parent_type is NULL.';

-- RLS unchanged: owner CRUD policies from 0002 still apply (the new
-- columns aren't part of any policy condition). Phase 3 widens these
-- policies to let invited clients also upload attachments.
