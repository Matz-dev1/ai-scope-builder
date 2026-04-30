-- 0007_realtime.sql — Phase 3 §5.4: enable Postgres logical replication
-- broadcasts on the tables we want to sync between owner ↔ client tabs.
--
-- Supabase ships a default publication called supabase_realtime. Tables
-- aren't in it unless you add them explicitly. RLS still gates which
-- broadcasts each subscriber receives — we don't have to do anything
-- extra for security.
--
-- Wrapped in a DO block so the migration is idempotent (ALTER PUBLICATION
-- ADD TABLE errors if the table is already a member). Useful when
-- re-running locally or when Supabase auto-adds tables in some flows.

do $$
declare
  t text;
begin
  for t in select unnest(array[
    'comments',
    'tasks',
    'pages',
    'files',
    'reactions'
  ])
  loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
