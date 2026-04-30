import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import type { Json } from '@/lib/types'

export type TaskStatus = 'idea' | 'agreed' | 'in_progress' | 'review' | 'done'
export type TaskPriority = 'low' | 'medium' | 'high'

/**
 * Concrete shapes for public.tasks rows.
 *
 * Defined as flat interfaces (rather than reaching into the generated
 * `Database` type) because TS 6's stricter inference combined with the
 * deeply-recursive Database type triggers TS2589 inside `vue-tsc -b`.
 * The shapes are kept aligned with src/lib/types.ts manually — any
 * schema drift surfaces as a type error in the supabase calls below.
 */
export interface Task {
  id: string
  workspace_id: string
  title: string
  description: Json | null
  status: TaskStatus
  priority: TaskPriority
  position: number
  created_by: string | null
  created_at: string
  updated_at: string
}

interface TaskInsert {
  workspace_id: string
  title: string
  status?: TaskStatus
  priority?: TaskPriority
  position?: number
  created_by?: string | null
  description?: Json | null
}

interface TaskUpdate {
  title?: string
  status?: TaskStatus
  priority?: TaskPriority
  position?: number
  description?: Json | null
}

/** All status enum values, in display order. */
export const TASK_STATUSES: readonly TaskStatus[] = [
  'idea',
  'agreed',
  'in_progress',
  'review',
  'done',
] as const

/** Status → human-readable label. */
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  idea: 'Idea',
  agreed: 'Agreed',
  in_progress: 'In progress',
  review: 'Review',
  done: 'Done',
}

/**
 * Cache of tasks for a single workspace. Calling `loadByWorkspace` with
 * a different ID resets the cache. The store is workspace-scoped (one
 * kanban per workspace) since the 0010 reshape; the previous page-scoped
 * model added clutter without solving any real problem.
 */
export const useTasksStore = defineStore('tasks', () => {
  // shallowRef instead of ref: avoids the UnwrapRef<Task[]> recursion that
  // hits TS2589 in `vue-tsc -b`. Mutations must always be reassignments
  // (list.value = ...) for reactivity — push/splice would not notify
  // consumers. All mutators below already follow that pattern.
  const list = shallowRef<Task[]>([])
  const workspaceId = ref<string | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Load tasks for a workspace, ordered by status then position. Idempotent. */
  async function loadByWorkspace(wsId: string) {
    if (workspaceId.value !== wsId) {
      list.value = []
    }
    workspaceId.value = wsId
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('tasks')
      .select('*')
      .eq('workspace_id', wsId)
      .order('status', { ascending: true })
      .order('position', { ascending: true })

    if (err) {
      error.value = err.message
    } else {
      list.value = data ?? []
    }
    loading.value = false
  }

  /**
   * Create a task in the given column. Position is appended (max + 1)
   * within that status. Optimistic insert via the returned row.
   */
  async function create(input: {
    workspaceId: string
    title: string
    status?: TaskStatus
    priority?: TaskPriority
  }) {
    const status = input.status ?? 'idea'
    // Find next position within the target status column. Imperative loop
    // (vs filter+map) keeps TS inference shallow enough for `vue-tsc -b`
    // (TypeScript 6 + Supabase's deep generic Database type otherwise hits
    // TS2589: "Type instantiation is excessively deep").
    let maxPos = -1
    for (const t of list.value) {
      if (t.status === status && t.position > maxPos) maxPos = t.position
    }
    const nextPos = maxPos + 1

    const { data: userResp } = await supabase.auth.getUser()
    const createdBy = userResp.user?.id ?? null

    // Extracted to a typed local to keep Supabase's chained-call type
    // inference shallow enough to compile (TS2589 otherwise).
    const row: TaskInsert = {
      workspace_id: input.workspaceId,
      title: input.title,
      status,
      priority: input.priority ?? 'medium',
      position: nextPos,
      created_by: createdBy,
    }

    // .single<Task>() pins the return type so TS doesn't have to infer it
    // from the chained call (avoids TS2589 in build mode).
    const { data, error: err } = await supabase.from('tasks').insert(row).select().single<Task>()

    if (err) throw err
    if (!data) throw new Error('Insert returned no row')
    const newTask: Task = data as Task
    // concat() rather than push() / spread to avoid TS2589 from the
    // Ref<Task[]> + Supabase return-type interaction in `vue-tsc -b`.
    list.value = list.value.concat([newTask])
    return newTask
  }

  /**
   * Generic field update. Optimistic — local state changes first.
   * Used by the detail panel (title, description, priority, status).
   */
  async function updateField(
    id: string,
    patch: Partial<Pick<Task, 'title' | 'description' | 'status' | 'priority'>>,
  ) {
    // shallowRef only notifies on `.value = ...` reassignments. Index
    // mutations like list.value[idx] = ... are silent — consumers
    // (TaskList watch, TaskDetail computed) wouldn't see the update
    // until the next reassignment. So always replace the whole array.
    const previous = list.value
    list.value = previous.map((t) => (t.id === id ? { ...t, ...patch } : t))

    const update: TaskUpdate = patch
    const { data, error: err } = await supabase
      .from('tasks')
      .update(update)
      .eq('id', id)
      .select()
      .single<Task>()

    if (err) {
      // Revert.
      list.value = previous
      throw err
    }

    // Replace the in-memory row with the canonical server row (it has the
    // bumped updated_at). Reassign the array, not the slot.
    if (data) {
      const fresh: Task = data as Task
      list.value = list.value.map((t) => (t.id === id ? fresh : t))
    }
  }

  /**
   * Persist a kanban reorder. Receives the desired (id, status, position)
   * for every task that may have moved. Optimistic local update first,
   * then one UPDATE per row whose status or position actually changed.
   */
  async function persistOrdering(updates: { id: string; status: TaskStatus; position: number }[]) {
    const previous = list.value
    const byId = new Map(previous.map((t) => [t.id, t]))

    const next = previous.map((t) => {
      const u = updates.find((x) => x.id === t.id)
      return u && (u.status !== t.status || u.position !== t.position)
        ? { ...t, status: u.status, position: u.position }
        : t
    })
    list.value = next

    const changed = updates.filter((u) => {
      const prev = byId.get(u.id)
      return prev && (prev.status !== u.status || prev.position !== u.position)
    })

    if (changed.length === 0) return

    const results = await Promise.all(
      changed.map((u) => {
        const update: TaskUpdate = { status: u.status, position: u.position }
        return supabase.from('tasks').update(update).eq('id', u.id)
      }),
    )

    const firstError = results.find((r) => r.error)?.error
    if (firstError) {
      list.value = previous
      throw firstError
    }
  }

  /** Delete a task. Optimistic. */
  async function remove(id: string) {
    const previous = list.value
    list.value = list.value.filter((t) => t.id !== id)

    const { error: err } = await supabase.from('tasks').delete().eq('id', id)
    if (err) {
      list.value = previous
      throw err
    }
  }

  /** Drop the in-memory cache. Called on sign-out. */
  function reset() {
    list.value = []
    workspaceId.value = null
    loading.value = false
    error.value = null
  }

  // ----- Realtime apply (called by useWorkspaceRealtime) -----
  // Tasks list is scoped to one workspace at a time. Ignore events for
  // tasks in other workspaces — switching workspace triggers a fresh
  // loadByWorkspace from scratch.

  function applyRealtimeInsert(row: Task) {
    if (workspaceId.value !== row.workspace_id) return
    if (list.value.some((t) => t.id === row.id)) return
    list.value = list.value.concat([row])
  }

  function applyRealtimeUpdate(row: Task) {
    if (workspaceId.value !== row.workspace_id) {
      // Task moved away from our workspace (only via direct DB edit;
      // app code can't move tasks across workspaces). Drop it locally.
      if (list.value.some((t) => t.id === row.id)) {
        list.value = list.value.filter((t) => t.id !== row.id)
      }
      return
    }
    if (!list.value.some((t) => t.id === row.id)) {
      // Task moved INTO our workspace. Add it.
      list.value = list.value.concat([row])
      return
    }
    list.value = list.value.map((t) => (t.id === row.id ? row : t))
  }

  function applyRealtimeDelete(id: string) {
    if (!list.value.some((t) => t.id === id)) return
    list.value = list.value.filter((t) => t.id !== id)
  }

  return {
    list,
    workspaceId,
    loading,
    error,
    loadByWorkspace,
    create,
    updateField,
    persistOrdering,
    remove,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
