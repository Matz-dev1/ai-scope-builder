-- Tasks: add assignee + due-at fields. Both nullable.
--
-- assignee_id references auth.users so we can RLS-filter "tasks
-- assigned to me" cheaply and so cascade-on-user-delete (rare,
-- but possible) doesn't leave dangling references.
-- Nullable because not every task has an owner (esp. backlog).
--
-- due_at is a timestamptz so we can do "overdue", "due today",
-- "due this week" filters directly. Nullable because most tasks
-- don't have a hard deadline.

alter table public.tasks
  add column assignee_id uuid references auth.users(id) on delete set null,
  add column due_at timestamptz;

-- Index for the "my open tasks" query path (workspace-scoped,
-- assignee-scoped, ordered by due_at). Partial on non-null
-- assignee to keep the index small.
create index tasks_assignee_due_idx
  on public.tasks (workspace_id, assignee_id, due_at)
  where assignee_id is not null;

comment on column public.tasks.assignee_id is
  'auth.users.id of the freelancer/client this task is assigned to. NULL = unassigned.';
comment on column public.tasks.due_at is
  'Optional hard deadline. NULL = no due date.';
