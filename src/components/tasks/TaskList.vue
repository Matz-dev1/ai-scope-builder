<script setup lang="ts">
/**
 * Kanban view. Five status columns, each backed by its own ref<Task[]>
 * and bound to a plain Sortable.js instance in onMounted.
 *
 * History: this has been rewritten three times.
 *  1. ref<ColumnMap> + <VueDraggable v-model="columns[status]">
 *     — first cross-column drop didn't persist; subsequent drags
 *     were dead. Cause: syncColumns reassigned columns.value,
 *     swapping all five inner array references at once and
 *     orphaning Sortable bindings.
 *  2. useDraggable composable + per-column refs — Sortable never
 *     bound at all (composable's ref-watching plus our function-ref
 *     :ref callback didn't play nicely under v-for).
 *  3. Plain Sortable.create on each column element in onMounted —
 *     this version. No composable, no v-model, no template refs
 *     under v-for. We render the cards from per-column refs;
 *     Sortable mutates the DOM during drag; @end reads the DOM
 *     and persists; the store update triggers syncColumns, which
 *     refreshes the per-column refs to match the persisted state.
 *
 * Vue's keyed v-for then renders the new state — and because the
 * order matches what Sortable left in the DOM, no DOM nodes move
 * during the diff. No flicker, no fight.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Sortable from 'sortablejs'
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
const colIdea = ref<Task[]>([])
const colAgreed = ref<Task[]>([])
const colInProgress = ref<Task[]>([])
const colReview = ref<Task[]>([])
const colDone = ref<Task[]>([])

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
// Per-column template refs. ref="ideaEl" works (static name) so we
// avoid the function-ref dance the previous attempts used. Each
// column gets its own static ref name; we explicitly mount Sortable
// on each in onMounted. No v-for over status — five separate
// <section>s in the template.
const ideaEl = ref<HTMLElement | null>(null)
const agreedEl = ref<HTMLElement | null>(null)
const inProgressEl = ref<HTMLElement | null>(null)
const reviewEl = ref<HTMLElement | null>(null)
const doneEl = ref<HTMLElement | null>(null)

const sortableInstances: Sortable[] = []

function bindSortables() {
  // Tear down anything we created on a prior bind.
  for (const s of sortableInstances) s.destroy()
  sortableInstances.length = 0

  if (props.readOnly) return // guests don't need drag bindings at all

  const columns: [HTMLElement | null, TaskStatus][] = [
    [ideaEl.value, 'idea'],
    [agreedEl.value, 'agreed'],
    [inProgressEl.value, 'in_progress'],
    [reviewEl.value, 'review'],
    [doneEl.value, 'done'],
  ]
  for (const [el] of columns) {
    if (!el) continue
    sortableInstances.push(
      Sortable.create(el, {
        group: 'asb-tasks-board',
        animation: 150,
        ghostClass: 'opacity-50',
        chosenClass: 'ring-2 ring-brand',
        onEnd: () => onDragEnd(),
      }),
    )
  }
}

onMounted(async () => {
  await nextTick() // wait for refs to populate
  bindSortables()
})

// If readOnly flips at runtime (rare; client → owner promotion etc.),
// rebind so drag becomes available / disabled.
watch(
  () => props.readOnly,
  () => {
    void nextTick().then(bindSortables)
  },
)

onBeforeUnmount(() => {
  for (const s of sortableInstances) s.destroy()
  sortableInstances.length = 0
})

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

  // DOM is the source of truth: Sortable has finished mutating it
  // by now. Walk every [data-column-status] section and read its
  // [data-task-id] children in order.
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

    <!-- Kanban — five sections written explicitly. The previous v-for
         over TASK_STATUSES looked nicer but couldn't play with static
         template refs (you can't do `:ref="ideaEl"` with a v-for-scoped
         name), and function-ref callbacks didn't bind reliably under
         the composable approach. -->
    <div
      v-else
      ref="kanbanRef"
      class="grid min-h-0 flex-1 grid-cols-5 gap-3 overflow-x-auto px-6 py-4"
    >
      <!-- Idea -->
      <section
        data-column-status="idea"
        class="flex min-w-[14rem] flex-col rounded-lg bg-slate-100/70 ring-1 ring-slate-200"
        :class="['border-t-4', columnAccent.idea]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.idea }}
          </span>
          <span class="text-xs text-muted">{{ colIdea.length }}</span>
        </header>
        <div v-if="!props.readOnly && composerOpen" class="px-2 pb-2">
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
        <div ref="ideaEl" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colIdea"
            :key="task.id"
            :data-task-id="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
        </div>
        <p
          v-if="colIdea.length === 0"
          class="pointer-events-none px-3 pb-3 text-center text-xs italic text-muted"
        >
          Drop tasks here
        </p>
      </section>

      <!-- Agreed -->
      <section
        data-column-status="agreed"
        class="flex min-w-[14rem] flex-col rounded-lg bg-slate-100/70 ring-1 ring-slate-200"
        :class="['border-t-4', columnAccent.agreed]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.agreed }}
          </span>
          <span class="text-xs text-muted">{{ colAgreed.length }}</span>
        </header>
        <div ref="agreedEl" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colAgreed"
            :key="task.id"
            :data-task-id="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
        </div>
        <p
          v-if="colAgreed.length === 0"
          class="pointer-events-none px-3 pb-3 text-center text-xs italic text-muted"
        >
          Drop tasks here
        </p>
      </section>

      <!-- In progress -->
      <section
        data-column-status="in_progress"
        class="flex min-w-[14rem] flex-col rounded-lg bg-slate-100/70 ring-1 ring-slate-200"
        :class="['border-t-4', columnAccent.in_progress]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.in_progress }}
          </span>
          <span class="text-xs text-muted">{{ colInProgress.length }}</span>
        </header>
        <div ref="inProgressEl" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colInProgress"
            :key="task.id"
            :data-task-id="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
        </div>
        <p
          v-if="colInProgress.length === 0"
          class="pointer-events-none px-3 pb-3 text-center text-xs italic text-muted"
        >
          Drop tasks here
        </p>
      </section>

      <!-- Review -->
      <section
        data-column-status="review"
        class="flex min-w-[14rem] flex-col rounded-lg bg-slate-100/70 ring-1 ring-slate-200"
        :class="['border-t-4', columnAccent.review]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.review }}
          </span>
          <span class="text-xs text-muted">{{ colReview.length }}</span>
        </header>
        <div ref="reviewEl" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colReview"
            :key="task.id"
            :data-task-id="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
        </div>
        <p
          v-if="colReview.length === 0"
          class="pointer-events-none px-3 pb-3 text-center text-xs italic text-muted"
        >
          Drop tasks here
        </p>
      </section>

      <!-- Done -->
      <section
        data-column-status="done"
        class="flex min-w-[14rem] flex-col rounded-lg bg-slate-100/70 ring-1 ring-slate-200"
        :class="['border-t-4', columnAccent.done]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.done }}
          </span>
          <span class="text-xs text-muted">{{ colDone.length }}</span>
        </header>
        <div ref="doneEl" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colDone"
            :key="task.id"
            :data-task-id="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
        </div>
        <p
          v-if="colDone.length === 0"
          class="pointer-events-none px-3 pb-3 text-center text-xs italic text-muted"
        >
          Drop tasks here
        </p>
      </section>
    </div>
  </div>
</template>
