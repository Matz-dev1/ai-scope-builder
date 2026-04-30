-- 0010_reshape_pages_tasks.sql — Phase 3.5 reshape.
--
-- Two structural changes:
--
-- 1. tasks become workspace-scoped (one kanban per workspace) instead of
--    page-scoped. The current model — pages-as-task-containers — added
--    UI clutter without solving a real problem. From now on:
--
--       workspace ──< tasks
--       workspace ──< pages (independent rich docs)
--
--    Migration steps:
--      a. Add tasks.workspace_id (nullable for now)
--      b. Backfill from tasks.page_id → pages.workspace_id
--      c. Make tasks.workspace_id NOT NULL + indexed
--      d. Drop tasks.page_id (and its index/policy fragments)
--
-- 2. pages become Notion-style rich docs.
--      a. Add pages.body jsonb (Tiptap doc; like task descriptions but
--         at page scale)
--      b. Existing rows keep their titles, body starts NULL
--      c. Existing pages stay around; the freelancer can fill them in or
--         delete them via the new Pages section UI

-- ============================================================================
-- 1a / 1b: tasks.workspace_id with backfill
-- ============================================================================
alter table public.tasks
  add column workspace_id uuid references public.workspaces (id) on delete cascade;

update public.tasks t
   set workspace_id = p.workspace_id
  from public.pages p
 where p.id = t.page_id;

-- ============================================================================
-- 1c: lock the column down + index for the new query path
-- ============================================================================
alter table public.tasks
  alter column workspace_id set not null;

create index tasks_workspace_id_position_idx
  on public.tasks (workspace_id, position);

-- ============================================================================
-- 1d: drop the old page_id linkage
-- The tasks RLS policies in 0005_client_layer.sql joined through
-- pages — drop those before removing the column, then re-add policies
-- that gate by workspace_id directly (cleaner + faster).
-- ============================================================================
drop policy if exists "tasks: read by access" on public.tasks;
drop policy if exists "tasks: owner insert"   on public.tasks;
drop policy if exists "tasks: owner update"   on public.tasks;
drop policy if exists "tasks: owner delete"   on public.tasks;

drop index if exists tasks_page_id_position_idx;
drop index if exists tasks_page_id_status_idx;

alter table public.tasks
  drop column page_id;

-- New, simpler RLS — directly via workspace_id.
create policy "tasks: read by access" on public.tasks for select
  using (public.has_workspace_access(workspace_id));

create policy "tasks: owner insert" on public.tasks for insert
  with check (public.is_owner(workspace_id));

create policy "tasks: owner update" on public.tasks for update
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));

create policy "tasks: owner delete" on public.tasks for delete
  using (public.is_owner(workspace_id));

-- ============================================================================
-- 2: pages.body for Notion-style rich content
-- ============================================================================
alter table public.pages
  add column body jsonb;

comment on column public.pages.body is
  'Tiptap JSON doc representing the rich body of a Notion-style page. NULL = empty page (just a title).';
