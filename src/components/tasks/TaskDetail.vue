<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatDistanceToNow } from 'date-fns'
import {
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  useTasksStore,
  type TaskPriority,
  type TaskStatus,
} from '@/stores/tasks'
import { useMembersStore, type WorkspaceMember } from '@/stores/members'
import type { Json } from '@/lib/types'
import RichEditor from '@/components/ui/RichEditor.vue'
import CommentThread from '@/components/comments/CommentThread.vue'
import FileDropzone from '@/components/ui/FileDropzone.vue'
import { VueDatePicker } from '@vuepic/vue-datepicker'
import '@vuepic/vue-datepicker/dist/main.css'

const props = withDefaults(
  defineProps<{
    taskId: string
    workspaceId: string
    /** When true: title is read-only, status/priority pills are disabled,
     * description editor is read-only. Comments + reactions + file
     * uploads stay enabled — that's how clients participate. */
    readOnly?: boolean
  }>(),
  { readOnly: false },
)
const emit = defineEmits<{ close: [] }>()

const tasks = useTasksStore()
const members = useMembersStore()

// Lazy-load workspace members the first time the drawer opens for
// this workspace. listFor returns [] until then; the assignee
// picker just shows "Unassigned" as the only option until the load
// resolves.
onMounted(() => {
  members.loadByWorkspace(props.workspaceId).catch((e) => {
    console.error('[TaskDetail] members load failed', e)
  })
})

/** Members with a real auth.users row — only those can be assignees,
 * since `assignee_id` references auth.users(id). Invitees that
 * haven't accepted yet have user_id=null and are filtered out. */
const assignableMembers = computed<WorkspaceMember[]>(() =>
  members.listFor(props.workspaceId).filter((m) => m.user_id !== null),
)

function memberLabel(m: WorkspaceMember): string {
  return m.display_name?.trim() || m.email
}

const assigneeMember = computed<WorkspaceMember | null>(() => {
  if (!task.value?.assignee_id) return null
  return assignableMembers.value.find((m) => m.user_id === task.value!.assignee_id) ?? null
})

/** The task being viewed. Reactive — kanban edits propagate in real time. */
const task = computed(() => tasks.list.find((t) => t.id === props.taskId) ?? null)

/** Local drafts. Synced from `task` on change; debounced back into the store. */
const titleDraft = ref('')
const descriptionDraft = ref<object | null>(null)

/** Description editor is in view-mode by default — the description
 * shows as a rendered preview, click Edit to switch to the toolbar
 * editor. Same UX pattern as Notion/Confluence task descriptions. */
const descriptionEditing = ref(false)

/** Track which task we're currently editing so we don't push stale drafts
 * back into the store after the drawer switches to a different task. */
const driverTaskId = ref<string | null>(null)
let saveTimer: ReturnType<typeof setTimeout> | null = null
/** Pending patch waiting to be sent. Held alongside saveTimer so a
 * synchronous flush (close / unmount / task switch) can drain it
 * without waiting for the debounce. */
let pendingPatch: { title?: string; description?: object | null } = {}

/**
 * Track the last task id we hydrated drafts from. When the realtime
 * echo of our own save updates `task` (same id, fresh object ref),
 * we keep our local drafts intact — re-seeding from the echo would
 * stomp keystrokes typed between save and echo. Same pattern as
 * PageEditor's lastSeenPageId.
 */
watch(
  task,
  (next) => {
    if (!next) {
      // Drawer is closing or task was deleted from underneath us.
      // Drain any pending save before losing the driver id.
      flushPending()
      driverTaskId.value = null
      return
    }
    if (driverTaskId.value !== next.id) {
      // Switching to a different task. Flush the previous task's
      // pending edits FIRST so they go to the right id, then
      // hydrate drafts from the canonical row of the new task.
      flushPending()
      titleDraft.value = next.title
      descriptionDraft.value = (next.description as object | null) ?? null
      driverTaskId.value = next.id
      // Reset view mode whenever we switch to a different task — never
      // carry an in-progress edit across tasks.
      descriptionEditing.value = false
    }
  },
  { immediate: true },
)

/** True when the stored description is missing or only an empty doc.
 * We can't just check for null — Tiptap saves an empty paragraph as
 * `{type:'doc', content:[{type:'paragraph'}]}`, which is non-null but
 * visually empty. */
const descriptionEmpty = computed(() => {
  const d = descriptionDraft.value as { content?: { content?: unknown[] }[] } | null
  if (!d) return true
  const blocks = d.content
  if (!blocks || blocks.length === 0) return true
  // One empty paragraph counts as empty.
  if (blocks.length === 1) {
    const inner = blocks[0]?.content
    if (!inner || inner.length === 0) return true
  }
  return false
})

function startEdit() {
  if (props.readOnly) return
  descriptionEditing.value = true
}

function endEdit() {
  descriptionEditing.value = false
}

function scheduleSave(patch: { title?: string; description?: object | null }) {
  const id = driverTaskId.value
  if (!id) return
  // Merge into the pending patch so multiple field changes within
  // the debounce window collapse into a single network UPDATE.
  pendingPatch = { ...pendingPatch, ...patch }
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void commitPending()
  }, 600)
}

/**
 * Send `pendingPatch` to the server immediately (skipping any
 * remaining debounce time) and clear local state. Safe to call
 * multiple times — second call is a no-op.
 *
 * Called from:
 *  - debounce timeout (the normal path)
 *  - flushPending() — close, unmount, task switch
 * Returns the in-flight promise so callers can `await` it if they
 * need ordering, but it's fire-and-forget for the close paths
 * (browsers don't wait for unhandled promises during navigation).
 */
async function commitPending(): Promise<void> {
  const id = driverTaskId.value
  if (!id) return
  if (Object.keys(pendingPatch).length === 0) return
  // Tiptap emits the doc as a generic `object`; the store column is the
  // stricter `Json` union. Cast at the boundary — Tiptap docs are valid JSON.
  const persisted = pendingPatch as { title?: string; description?: Json | null }
  pendingPatch = {}
  try {
    await tasks.updateField(id, persisted)
  } catch (err) {
    console.error('[task-detail] save failed:', err)
  }
}

/**
 * Drain any pending debounce immediately. Called before close,
 * before task switch, and on unmount — every code path where
 * keystrokes typed in the last 600ms would otherwise be lost.
 */
function flushPending(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  // Do NOT await — close paths need to be synchronous, and the
  // promise's catch handler logs failures. The network request is
  // already in flight by the time the function returns.
  void commitPending()
}

watch(titleDraft, (next) => {
  if (!task.value || task.value.title === next) return
  scheduleSave({ title: next.trim() || 'Untitled' })
})

watch(descriptionDraft, (next) => {
  if (!task.value) return
  // Suppress the redundant save fired by the task-watcher's hydration:
  // when a task switches, the watcher above sets descriptionDraft to
  // the canonical value, which then trips this watcher and would
  // schedule a no-op write. Bail when the local draft already equals
  // the stored value (reference compare is enough — store always sets
  // a fresh object on realtime echo, so equal-by-reference can only
  // happen right after hydration).
  if (next === task.value.description) return
  scheduleSave({ description: next })
})

// Status / priority change immediately (no debounce — single click intent).
async function setStatus(s: TaskStatus) {
  if (!task.value) return
  try {
    await tasks.updateField(task.value.id, { status: s })
  } catch (err) {
    console.error('[task-detail] setStatus failed:', err)
  }
}

async function setPriority(p: TaskPriority) {
  if (!task.value) return
  try {
    await tasks.updateField(task.value.id, { priority: p })
  } catch (err) {
    console.error('[task-detail] setPriority failed:', err)
  }
}

async function setAssignee(userId: string | null) {
  if (!task.value) return
  try {
    await tasks.updateField(task.value.id, { assignee_id: userId })
  } catch (err) {
    console.error('[task-detail] setAssignee failed:', err)
  }
}

function onAssigneeChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value
  void setAssignee(v === '' ? null : v)
}

/** Due-date binding for VueDatePicker. The component prefers a Date
 * object (or null) for v-model; we round-trip ISO ↔ Date here.
 *
 * We dropped the native <input type="datetime-local"> because:
 *   1. Mid-typing an incomplete year set input.value to "" and the
 *      change handler ate user keystrokes.
 *   2. Chrome let users type 5-digit years.
 *   3. Time-of-day was overkill for "due date".
 *
 * VueDatePicker is calendar-only here (`enable-time-picker="false"`)
 * with `auto-apply` so a single click commits, no Save button. */
const dueValue = computed<Date | null>({
  get() {
    const at = task.value?.due_at
    if (!at) return null
    const d = new Date(at)
    return isNaN(d.getTime()) ? null : d
  },
  set(next) {
    if (!task.value) return
    const iso = next ? next.toISOString() : null
    void tasks.updateField(task.value.id, { due_at: iso }).catch((err) => {
      console.error('[task-detail] setDueAt failed:', err)
    })
  },
})

/** Human-readable due indicator: "Overdue · 2 days ago" / "Due today"
 * / "Due in 3 days" / "Due Mar 12". Returns null when there's no
 * due date. */
const dueLabel = computed<string | null>(() => {
  const at = task.value?.due_at
  if (!at) return null
  const due = new Date(at)
  if (isNaN(due.getTime())) return null
  const now = new Date()
  const diffMs = due.getTime() - now.getTime()
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24))
  if (diffMs < 0) return `Overdue · ${formatDistanceToNow(due, { addSuffix: true })}`
  if (diffDays === 0) return 'Due today'
  if (diffDays === 1) return 'Due tomorrow'
  if (diffDays > 1 && diffDays <= 7) return `Due in ${diffDays} days`
  return `Due ${due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
})

const isOverdue = computed(() => {
  const at = task.value?.due_at
  if (!at) return false
  return new Date(at).getTime() < Date.now()
})

const updatedRel = computed(() =>
  task.value ? formatDistanceToNow(new Date(task.value.updated_at), { addSuffix: true }) : '',
)

/**
 * Centralized close path. Always flushPending FIRST so a save in
 * flight doesn't get dropped by the parent unmounting the drawer.
 * Wired to the X button, the backdrop click, and the Esc handler
 * below — every way a user can dismiss the drawer.
 */
function requestClose() {
  flushPending()
  emit('close')
}

// Close on Esc, but only if focus isn't inside a contentEditable region
// (i.e. don't fight the Tiptap key handlers).
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  const target = e.target as HTMLElement | null
  if (target?.isContentEditable) return
  requestClose()
}

// Last-ditch flush: the parent removes the drawer (?t= cleared)
// without going through requestClose. onBeforeUnmount catches that
// path so a debounce in flight at navigation time still saves.
onBeforeUnmount(flushPending)

const PRIORITIES: { value: TaskPriority; label: string; class: string }[] = [
  { value: 'low', label: 'Low', class: 'bg-slate-300' },
  { value: 'medium', label: 'Medium', class: 'bg-amber-400' },
  { value: 'high', label: 'High', class: 'bg-red-500' },
]

// Min/max bounds for the due-date picker. minDate = today's local
// midnight so past years vanish from the year selector and past
// days in the current month render as disabled. Computed (not a
// constant) so the picker stays accurate across day boundaries
// without a page reload.
const minDueDate = computed(() => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
})
const maxDueDate = new Date('2099-12-31')
</script>

<template>
  <Teleport to="body">
    <!-- Backdrop on its own positioned layer. backdrop-blur removed —
         it creates its own stacking context that competes with the drawer
         and was eating pointer events. Plain dim is fine. -->
    <div
      v-if="task"
      class="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="requestClose"
    />
    <aside
      v-if="task"
      class="fixed top-0 right-0 z-50 flex h-full w-full max-w-xl flex-col border-l border-white/[0.06] bg-[color:var(--color-surface)] shadow-2xl shadow-black/40"
      role="dialog"
      aria-modal="true"
      @keydown="onKeydown"
    >
      <div class="flex h-full flex-col">
        <header
          class="flex shrink-0 items-center justify-between border-b border-[color:var(--color-rule)] px-5 py-3"
        >
          <div class="flex items-center gap-2">
            <span class="badge badge-muted">Task</span>
          </div>
          <button
            type="button"
            class="flex size-7 items-center justify-center rounded-lg text-muted transition-all hover:bg-white/[0.06] hover:text-ink"
            aria-label="Close"
            @click="requestClose"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-4"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        <section class="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
          <!-- Title -->
          <input
            v-model="titleDraft"
            type="text"
            placeholder="Untitled"
            :readonly="props.readOnly"
            class="w-full rounded-md border-transparent bg-transparent px-1 py-1 text-xl font-semibold text-ink outline-none read-only:cursor-default focus:border-brand focus:ring-2 focus:ring-brand/20 read-only:focus:ring-0"
          />

          <!-- Status / priority / meta -->
          <dl class="grid grid-cols-[6rem_1fr] items-center gap-y-3 text-md">
            <dt class="text-muted">Status</dt>
            <dd class="flex flex-wrap gap-1">
              <button
                v-for="s in TASK_STATUSES"
                :key="s"
                type="button"
                :disabled="props.readOnly"
                class="rounded-full border px-2.5 py-0.5 text-sm font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40"
                :class="
                  task.status === s
                    ? 'border-brand/50 bg-brand/15 text-brand shadow-sm shadow-brand/10'
                    : 'border-white/[0.06] text-muted enabled:hover:border-white/10 enabled:hover:bg-white/[0.04] enabled:hover:text-ink'
                "
                @click="setStatus(s)"
              >
                {{ TASK_STATUS_LABELS[s] }}
              </button>
            </dd>

            <dt class="text-muted">Priority</dt>
            <dd class="flex flex-wrap gap-1">
              <button
                v-for="p in PRIORITIES"
                :key="p.value"
                type="button"
                :disabled="props.readOnly"
                class="flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40"
                :class="
                  task.priority === p.value
                    ? 'border-brand/50 bg-brand/15 text-brand shadow-sm shadow-brand/10'
                    : 'border-white/[0.06] text-muted enabled:hover:border-white/10 enabled:hover:bg-white/[0.04] enabled:hover:text-ink'
                "
                @click="setPriority(p.value)"
              >
                <span class="size-2 rounded-full" :class="p.class" aria-hidden="true" />
                {{ p.label }}
              </button>
            </dd>

            <dt class="text-muted">Assignee</dt>
            <dd class="flex items-center gap-2">
              <select
                :value="task.assignee_id ?? ''"
                :disabled="props.readOnly"
                class="rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-1 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-not-allowed disabled:opacity-60"
                @change="onAssigneeChange"
              >
                <option value="">Unassigned</option>
                <option
                  v-for="m in assignableMembers"
                  :key="m.user_id ?? m.email"
                  :value="m.user_id ?? ''"
                >
                  {{ memberLabel(m) }}{{ m.is_owner ? ' (owner)' : '' }}
                </option>
              </select>
              <span v-if="assigneeMember" class="text-[11px] text-muted">
                {{ assigneeMember.email }}
              </span>
            </dd>

            <dt class="text-muted">Due date</dt>
            <dd class="flex flex-wrap items-center gap-2">
              <!-- VueDatePicker — calendar-only (no time field), auto-
                   apply on click, no manual typing. format="yyyy-MM-dd"
                   matches our store shape; `placeholder` shows when
                   nothing is set. The component renders its own
                   clear button so the standalone Clear chip is gone. -->
              <VueDatePicker
                v-model="dueValue"
                :enable-time-picker="false"
                :disabled="props.readOnly"
                :clearable="!props.readOnly"
                auto-apply
                format="yyyy-MM-dd"
                placeholder="Pick a date"
                :min-date="minDueDate"
                :max-date="maxDueDate"
                prevent-min-max-navigation
                input-class-name="datepicker-input"
              />
              <span
                v-if="dueLabel"
                class="rounded-full px-2 py-0.5 text-[11px] font-medium"
                :class="isOverdue ? 'badge-danger' : 'badge-muted'"
              >
                {{ dueLabel }}
              </span>
            </dd>

            <dt class="text-muted">Updated</dt>
            <dd class="text-sm text-muted">{{ updatedRel }}</dd>
          </dl>

          <!-- Description editor — uses the same bare/page-canvas mode
               as Pages. That gives task descriptions the slash command,
               3-dot block menu, drag handle, @mentions, page-link
               picker, code blocks, todo lists, etc. — i.e. everything
               a Notion-style page can do. The view (read-only) state
               also renders bare so the layout doesn't jump between
               edit and view, just the affordances disappear. -->
          <div>
            <div class="mb-2 flex items-center justify-between">
              <p class="text-sm font-semibold uppercase tracking-wider text-muted">Description</p>
              <button
                v-if="!props.readOnly && !descriptionEditing"
                type="button"
                class="text-sm font-medium text-brand transition hover:underline"
                @click="startEdit"
              >
                {{ descriptionEmpty ? '+ Add' : 'Edit' }}
              </button>
              <button
                v-else-if="!props.readOnly && descriptionEditing"
                type="button"
                class="text-sm font-medium text-brand transition hover:underline"
                @click="endEdit"
              >
                Done
              </button>
            </div>

            <!-- Editing — bare canvas with a comfortable min-height so
                 an empty description still has a real click target.
                 px-10 gives the floating drag handle (size-7 + ~8px
                 floating-ui offset) enough room inside the drawer's
                 left edge so it doesn't extend past the drawer
                 itself when blocks are hovered.
                 uploadParent points at the task so /image uploads
                 attach to this task's files. -->
            <div v-if="descriptionEditing" class="flex min-h-[10rem] flex-col px-10">
              <RichEditor
                v-model="descriptionDraft"
                :workspace-id="props.workspaceId"
                upload-parent-type="task"
                :upload-parent-id="props.taskId"
                bare
                placeholder="Notes, requirements, acceptance criteria. Use @ to mention or / for blocks."
              />
            </div>

            <!-- View — empty state -->
            <p
              v-else-if="descriptionEmpty"
              class="rounded-md border border-dashed border-[color:var(--color-rule)] px-3 py-3 text-md italic text-muted"
            >
              No description yet.
            </p>

            <!-- View — rendered preview, read-only bare editor. -->
            <div v-else class="px-10">
              <RichEditor
                :model-value="descriptionDraft"
                :editable="false"
                :workspace-id="props.workspaceId"
                bare
              />
            </div>
          </div>

          <!-- Comments -->
          <CommentThread
            parent-type="task"
            :parent-id="task.id"
            :workspace-id="props.workspaceId"
          />

          <!-- Attachments -->
          <FileDropzone :workspace-id="props.workspaceId" parent-type="task" :parent-id="task.id" />
        </section>
      </div>
    </aside>
  </Teleport>
</template>
