<script setup lang="ts">
/**
 * Kanban view. Five status columns, each backed by its own ref<Task[]>
 * and bound to a Sortable.js instance via vue-draggable-plus's
 * useSortable composable.
 *
 * Why explicit per-column refs instead of one ref<ColumnMap>?
 * The previous version had subtle drag-drop bugs:
 *  - First cross-column drop visibly moved the card but didn't persist.
 *  - Subsequent drags couldn't even pick up cards.
 * Root cause: syncColumns reassigned columns.value to a brand-new
 * object on every store change, swapping out all five array
 * references at once. vue-draggable-plus's Sortable instances were
 * still bound to the OLD references, so DOM and array got out of
 * sync — which manifested as drops being silently reverted on the
 * next render and Sortable bindings becoming stale.
 *
 * Five separate refs whose values get reassigned independently keep
 * each Sortable bound to its own canonical array, and useSortable
 * (instead of <VueDraggable> with dynamic v-model) gives us a single
 * point of truth per column with no template-level magic.
 *
 * Drag-end still reads the DOM as source of truth — Sortable mutates
 * the DOM during drag, the @end callback runs synchronously after,
 * and walking [data-task-id] inside [data-column-status] is the most
 * reliable way to know "where is every task right now".
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useDraggable } from 'vue-draggable-plus'
import {
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  useTasksStore,
  type Task,
  type TaskStatus,
} from '@/stores/tasks'
import TaskCard from './TaskCard.vue'

const props = withDefaults(
  defineProps<{
    workspaceId: string
    /** When true: hide '+ New task', composer, drag handles, delete.
     * Clients can still click cards to open the detail drawer (where
     * they can read everything and post comments). */
    readOnly?: boolean
  }>(),
  { readOnly: false },
)
const emit = defineEmits<{ open: [id: string] }>()

const tasks = useTasksStore()

// ---------- per-column state ----------
// One ref per status. Reassigning these arrays in syncColumns is the
// only way they change; useSortable rebinds correctly when v-model
// (bound via the composable internally) sees a new array.
const colIdea = ref<Task[]>([])
const colAgreed = ref<Task[]>([])
const colInProgress = ref<Task[]>([])
const colReview = ref<Task[]>([])
const colDone = ref<Task[]>([])

// Type annotation omitted on purpose — Record<TaskStatus, Ref<Task[]>>
// hits TS2589 (excessively deep instantiation) under vue-tsc -b
// because Ref<T[]> recurses through Vue's UnwrapRef plumbing. Inferred
// types work fine and the template accesses are unchanged.
const columnsByStatus = {
  idea: colIdea,
  agreed: colAgreed,
  in_progress: colInProgress,
  review: colReview,
  done: colDone,
}

const persisting = ref(false)

function syncColumns() {
  const buckets: Record<TaskStatus, Task[]> = {
    idea: [],
    agreed: [],
    in_progress: [],
    review: [],
    done: [],
  }
  for (const t of tasks.list) buckets[t.status].push(t)
  for (const status of TASK_STATUSES) {
    buckets[status].sort((a, b) => a.position - b.position)
  }
  colIdea.value = buckets.idea
  colAgreed.value = buckets.agreed
  colInProgress.value = buckets.in_progress
  colReview.value = buckets.review
  colDone.value = buckets.done
}

watch(
  () => tasks.list,
  () => syncColumns(),
  { immediate: true },
)

onMounted(() => {
  tasks.loadByWorkspace(props.workspaceId)
})

watch(
  () => props.workspaceId,
  (next, prev) => {
    if (next && next !== prev) tasks.loadByWorkspace(next)
  },
)

// ---------- Sortable bindings ----------
// useDraggable wraps Sortable.js around a template ref + a Ref<T[]>.
// One call per column. The composable handles mount/unmount lifecycle,
// rebinds when the array reference changes (e.g. after syncColumns
// reassigns), and emits @end through the options.
const ideaEl = ref<HTMLElement>()
const agreedEl = ref<HTMLElement>()
const inProgressEl = ref<HTMLElement>()
const reviewEl = ref<HTMLElement>()
const doneEl = ref<HTMLElement>()

const sortableOptions = computed(() => ({
  group: 'asb-tasks-board',
  animation: 150,
  disabled: props.readOnly,
  ghostClass: 'opacity-50',
  chosenClass: 'ring-2 ring-brand',
  onEnd: onDragEnd,
}))

// Cast useDraggable to an opaque (any, any, any) signature locally.
// The generic version flows Ref<Task[]> through UseDraggableOptions<T>
// and recurses too deep for vue-tsc -b (TS2589) — same problem the
// stores hit, same kind of fix. Runtime behavior is unchanged.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const bind = useDraggable as unknown as (el: any, list: any, options: any) => void
bind(ideaEl, colIdea, sortableOptions)
bind(agreedEl, colAgreed, sortableOptions)
bind(inProgressEl, colInProgress, sortableOptions)
bind(reviewEl, colReview, sortableOptions)
bind(doneEl, colDone, sortableOptions)

// ---------- new task ----------
const composerOpen = ref(false)
const draftTitle = ref('')
const composerInputRef = ref<HTMLInputElement | null>(null)
const createError = ref('')

function openComposer() {
  composerOpen.value = true
  draftTitle.value = ''
  createError.value = ''
  nextTick(() => composerInputRef.value?.focus())
}

function cancelComposer() {
  composerOpen.value = false
  draftTitle.value = ''
  createError.value = ''
}

async function submitComposer() {
  const title = draftTitle.value.trim()
  if (!title) {
    cancelComposer()
    return
  }
  createError.value = ''
  try {
    await tasks.create({ workspaceId: props.workspaceId, title })
    draftTitle.value = ''
    nextTick(() => composerInputRef.value?.focus())
  } catch (err) {
    createError.value = err instanceof Error ? err.message : 'Failed to create task'
  }
}

// ---------- drag-drop ----------
const kanbanRef = ref<HTMLElement | null>(null)

async function onDragEnd() {
  if (persisting.value) return
  if (!kanbanRef.value) return

  // Walk the DOM. Each [data-column-status] section contains
  // [data-task-id] cards in their post-drop order. This sidesteps
  // any v-model / array-reference timing issues — Sortable has
  // already finished mutating the DOM by the time @end fires.
  const updates: { id: string; status: TaskStatus; position: number }[] = []
  const sections = kanbanRef.value.querySelectorAll<HTMLElement>('[data-column-status]')
  for (const section of Array.from(sections)) {
    const status = section.dataset.columnStatus as TaskStatus | undefined
    if (!status) continue
    const items = section.querySelectorAll<HTMLElement>('[data-task-id]')
    items.forEach((el, position) => {
      const id = el.dataset.taskId
      if (id) updates.push({ id, status, position })
    })
  }

  persisting.value = true
  try {
    await tasks.persistOrdering(updates)
  } catch (err) {
    console.error('[tasks] persistOrdering failed:', err)
  } finally {
    persisting.value = false
  }
}

// ---------- delete ----------
async function onRemove(id: string) {
  if (!confirm('Delete this task?')) return
  try {
    await tasks.remove(id)
  } catch (err) {
    console.error('[tasks] remove failed:', err)
  }
}

// ---------- column meta ----------
const columnAccent: Record<TaskStatus, string> = {
  idea: 'border-t-slate-400',
  agreed: 'border-t-blue-400',
  in_progress: 'border-t-amber-400',
  review: 'border-t-purple-400',
  done: 'border-t-emerald-400',
}

// Same TS2589 concern as columnsByStatus — leave inferred.
const columnElByStatus = {
  idea: ideaEl,
  agreed: agreedEl,
  in_progress: inProgressEl,
  review: reviewEl,
  done: doneEl,
}

const totalTasks = computed(() => tasks.list.length)
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- Toolbar -->
    <div class="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-3">
      <p class="text-sm text-muted">{{ totalTasks }} task<span v-if="totalTasks !== 1">s</span></p>
      <button
        v-if="!props.readOnly"
        type="button"
        class="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white transition hover:bg-brand/90"
        @click="openComposer"
      >
        + New task
      </button>
    </div>

    <!-- Loading / error -->
    <div v-if="tasks.loading" class="px-6 py-4 text-sm text-muted">Loading tasks…</div>
    <div
      v-else-if="tasks.error"
      class="m-6 rounded-lg bg-red-50 p-4 text-sm text-red-700 ring-1 ring-red-200"
      role="alert"
    >
      {{ tasks.error }}
    </div>

    <!-- Kanban -->
    <div
      v-else
      ref="kanbanRef"
      class="grid min-h-0 flex-1 grid-cols-5 gap-3 overflow-x-auto px-6 py-4"
    >
      <section
        v-for="status in TASK_STATUSES"
        :key="status"
        :data-column-status="status"
        class="flex min-w-[14rem] flex-col rounded-lg bg-slate-100/70 ring-1 ring-slate-200"
        :class="['border-t-4', columnAccent[status]]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS[status] }}
          </span>
          <span class="text-xs text-muted">{{ columnsByStatus[status].value.length }}</span>
        </header>

        <!-- Inline composer pinned to the Idea column. Owner only. -->
        <div v-if="!props.readOnly && status === 'idea' && composerOpen" class="px-2 pb-2">
          <form
            class="rounded-md bg-white p-2 shadow-sm ring-1 ring-brand/30"
            @submit.prevent="submitComposer"
          >
            <input
              ref="composerInputRef"
              v-model="draftTitle"
              type="text"
              placeholder="Task title"
              class="w-full rounded border border-slate-200 px-2 py-1 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              @keydown.escape.prevent="cancelComposer"
            />
            <div class="mt-2 flex justify-end gap-1">
              <button
                type="button"
                class="rounded px-2 py-1 text-xs text-muted hover:bg-slate-50"
                @click="cancelComposer"
              >
                Cancel
              </button>
              <button
                type="submit"
                :disabled="!draftTitle.trim()"
                class="rounded bg-brand px-2 py-1 text-xs font-medium text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Add
              </button>
            </div>
            <p v-if="createError" class="mt-1 text-xs text-red-600">{{ createError }}</p>
          </form>
        </div>

        <!-- The Sortable container. We attach Sortable via useSortable
             in script-setup; the template just gives us the element
             ref and renders task cards in column order. The :ref
             callback closes over the per-status ref so v-for can stay
             generic. -->
        <div
          :ref="(el) => (columnElByStatus[status].value = el as HTMLElement)"
          class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3"
        >
          <TaskCard
            v-for="task in columnsByStatus[status].value"
            :key="task.id"
            :data-task-id="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
        </div>

        <p
          v-if="columnsByStatus[status].value.length === 0"
          class="pointer-events-none px-3 pb-3 text-center text-xs italic text-muted"
        >
          Drop tasks here
        </p>
      </section>
    </div>
  </div>
</template>
