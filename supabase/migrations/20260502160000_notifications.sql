-- Notifications: per-user inbox of "things you should look at."
--
-- Scope is user-level (not workspace-level) because notifications
-- cross workspaces — a freelancer with 5 active workspaces wants
-- one inbox, not five. RLS gates by auth.uid() = user_id.
--
-- Triggers fire from the server side so notifications land even
-- when the recipient is offline:
--
--   1. comment INSERT → notify the assignee of the parent task
--      (when the parent_type='task' and the assignee isn't the
--      author of the comment).
--
--   2. tasks UPDATE → notify the new assignee when assignee_id
--      changes (and isn't the user who triggered the change).
--
-- Adding more triggers later is mechanical: one trigger function
-- per event, INSERT into public.notifications.

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
  -- Discriminator — string so we can add new types without a migration.
  -- Current values: 'comment_on_assigned_task', 'task_assigned'.
  type text NOT NULL,
  -- Free-form context for rendering. Always includes enough to build
  -- the route + the human-readable label without a follow-up query.
  -- Schema per type is documented next to the trigger that produces it.
  payload jsonb NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_user_unread_idx
  ON public.notifications (user_id, created_at DESC)
  WHERE read_at IS NULL;

CREATE INDEX notifications_user_recent_idx
  ON public.notifications (user_id, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Read: only the recipient.
CREATE POLICY "notifications: read own" ON public.notifications
  FOR SELECT USING (user_id = auth.uid());

-- Update: only the recipient (used to mark-as-read).
CREATE POLICY "notifications: update own" ON public.notifications
  FOR UPDATE USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Delete: only the recipient (used to dismiss).
CREATE POLICY "notifications: delete own" ON public.notifications
  FOR DELETE USING (user_id = auth.uid());

-- INSERT is service_role only — only the trigger functions write
-- here, never authenticated clients directly.

GRANT SELECT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;

-- Realtime so the bell badge updates instantly.
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;

-- ============================================================================
-- Trigger 1: comment on a task assigned to a user (not the commenter)
-- ============================================================================
-- Payload schema for type='comment_on_assigned_task':
--   {
--     "task_id": uuid,
--     "task_title": string,
--     "comment_id": uuid,
--     "actor_id": uuid,        -- the comment author
--     "workspace_id": uuid
--   }
CREATE OR REPLACE FUNCTION public.notify_comment_on_assigned_task()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task record;
BEGIN
  IF NEW.parent_type <> 'task' THEN RETURN NEW; END IF;

  SELECT id, title, assignee_id, workspace_id
    INTO v_task
    FROM public.tasks
   WHERE id = NEW.parent_id;

  IF NOT FOUND THEN RETURN NEW; END IF;
  IF v_task.assignee_id IS NULL THEN RETURN NEW; END IF;
  IF v_task.assignee_id = NEW.author_id THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (user_id, workspace_id, type, payload)
  VALUES (
    v_task.assignee_id,
    v_task.workspace_id,
    'comment_on_assigned_task',
    jsonb_build_object(
      'task_id', v_task.id,
      'task_title', v_task.title,
      'comment_id', NEW.id,
      'actor_id', NEW.author_id,
      'workspace_id', v_task.workspace_id
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER comments_notify_assignee
  AFTER INSERT ON public.comments
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_comment_on_assigned_task();

-- ============================================================================
-- Trigger 2: task assigned to user (or reassigned)
-- ============================================================================
-- Payload schema for type='task_assigned':
--   {
--     "task_id": uuid,
--     "task_title": string,
--     "actor_id": uuid | null, -- the user who set the assignment; null = system / unattributable
--     "workspace_id": uuid
--   }
CREATE OR REPLACE FUNCTION public.notify_task_assigned()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only fire when assignee actually changes.
  IF NEW.assignee_id IS NULL THEN RETURN NEW; END IF;
  IF OLD.assignee_id IS NOT DISTINCT FROM NEW.assignee_id THEN RETURN NEW; END IF;

  -- Don't notify the user who made the change (auth.uid() in the
  -- trigger is the user who issued the UPDATE).
  IF NEW.assignee_id = auth.uid() THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (user_id, workspace_id, type, payload)
  VALUES (
    NEW.assignee_id,
    NEW.workspace_id,
    'task_assigned',
    jsonb_build_object(
      'task_id', NEW.id,
      'task_title', NEW.title,
      'actor_id', auth.uid(),
      'workspace_id', NEW.workspace_id
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_notify_assigned
  AFTER UPDATE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_task_assigned();

-- Also fire on INSERT for the create-with-assignee path.
CREATE OR REPLACE FUNCTION public.notify_task_assigned_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.assignee_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.assignee_id = auth.uid() THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (user_id, workspace_id, type, payload)
  VALUES (
    NEW.assignee_id,
    NEW.workspace_id,
    'task_assigned',
    jsonb_build_object(
      'task_id', NEW.id,
      'task_title', NEW.title,
      'actor_id', auth.uid(),
      'workspace_id', NEW.workspace_id
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_notify_assigned_on_insert
  AFTER INSERT ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_task_assigned_on_insert();
