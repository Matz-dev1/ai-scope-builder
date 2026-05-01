-- Subpages: pages can now nest under other pages.
--
-- A page belongs to exactly one workspace (workspace_id stays
-- mandatory) but may optionally have a parent page within that same
-- workspace. ON DELETE CASCADE means deleting a page removes its
-- entire subtree — matches the user's expectation that "delete page"
-- behaves like Notion's delete (the chunk goes with everything in it).
--
-- We don't enforce "parent must be in the same workspace" with a CHECK
-- constraint because it would require a SECURITY DEFINER lookup and
-- the create RPCs already set workspace_id from the parent. RLS still
-- gates everything by workspace_id, so a stray cross-workspace parent
-- would still be invisible to other tenants.

ALTER TABLE pages
  ADD COLUMN parent_page_id uuid REFERENCES pages(id) ON DELETE CASCADE;

CREATE INDEX idx_pages_parent_page_id ON pages(parent_page_id);
