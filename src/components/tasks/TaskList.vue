<script setup lang="ts">
/**
 * Kanban view. Five status columns, read-only with respect to
 * positioning — drag-drop was dropped after three attempts at
 * making it stable across vue-draggable-plus / Sortable.js wrapping
 * paths. Tasks group into columns based on their `status` column;
 * users change status via the pills inside the TaskDetail drawer
 * (click a card to open it).
 *
 * If we want positional drag back later: this component renders
 * the canonical structure (`<section data-column-status>` →
 * `<div ref data-task-id>`), so re-attaching Sortable would only
 * need a script-level binding pass.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  useTasksStore,
  type Task,
  type TaskStatus,
} from '@/stores/tasks'
import TaskCard from './TaskCard.vue'
import { polished } from '@/lib/animate'

const props = withDefaults(
  defineProps<{
    workspaceId: string
    /** When true: hide '+ New task' / composer / delete. Clients can
     * still click cards to open the detail drawer. */
    readOnly?: boolean
  }>(),
  { readOnly: false },
)
const emit = defineEmits<{ open: [id: string] }>()

const tasks = useTasksStore()

// ---------- per-column derived state ----------
const colIdea = ref<Task[]>([])
const colAgreed = ref<Task[]>([])
const colInProgress = ref<Task[]>([])
const colReview = ref<Task[]>([])
const colDone = ref<Task[]>([])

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
  tasks.loadByWorkspace(props.workspaceId).catch((e) => {
    console.error('[TaskList] loadByWorkspace failed', e)
  })
})

watch(
  () => props.workspaceId,
  (next, prev) => {
    if (next && next !== prev) tasks.loadByWorkspace(next)
  },
)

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
// Cyan for Idea (kanban entry point), then the same hue family
// each column's cards use. 500-tone here is the saturated accent
// edge; the cards themselves use the 950/40 darker tint.
const columnAccent: Record<TaskStatus, string> = {
  idea: 'border-t-cyan-500',
  agreed: 'border-t-blue-500',
  in_progress: 'border-t-amber-500',
  review: 'border-t-purple-500',
  done: 'border-t-emerald-500',
}

const totalTasks = computed(() => tasks.list.length)
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- Toolbar -->
    <div
      class="flex shrink-0 items-center justify-between border-b border-[color:var(--color-rule)] px-4 py-2"
    >
      <p class="text-md text-muted">
        {{ totalTasks }} task<span v-if="totalTasks !== 1">s</span>
        <span class="ml-2 text-sm italic text-muted"> · click a task to change its status </span>
      </p>
      <button
        v-if="!props.readOnly"
        type="button"
        class="btn-primary px-3 py-1.5 text-md"
        @click="openComposer"
      >
        + New task
      </button>
    </div>

    <!-- Loading / error -->
    <div v-if="tasks.loading" class="px-6 py-4 text-md text-muted">Loading tasks…</div>
    <div
      v-else-if="tasks.error"
      class="m-6 rounded-lg bg-red-50 p-4 text-md text-red-700 ring-1 ring-red-200"
      role="alert"
    >
      {{ tasks.error }}
    </div>

    <!-- Kanban — five static sections, no drag bindings.
         < lg (under 1024px): vertical stack (single-column scroll).
               Tablets and small laptops fall in this band — the
               alternative (5-column horizontal scroll) was annoying
               because the user had to swipe sideways to reach
               anything past the second column.
         lg+:  horizontal flex. Each column is `flex-1 basis-0
               min-w-[12rem]` so all five share available width
               evenly when the viewport is wide enough; below the
               192px-per-column floor, the row overflows and
               horizontal scroll kicks in. Earlier iteration used
               fixed w-72 (288px) per column, which caused the
               rightmost ("Done") column to clip off the right
               edge of the viewport at typical desktop widths
               (1280-1440px) once you account for the 192px
               sidebar + 48px padding + four 12px gaps. -->

    <div
      v-else
      class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-4 lg:flex-row lg:overflow-x-auto lg:overflow-y-hidden lg:px-6 lg:pb-6"
    >
      <!-- Idea -->
      <section
        class="flex flex-col rounded-lg bg-[color:var(--color-surface-2)]/70 ring-1 ring-[color:var(--color-rule)] lg:min-w-[12rem] lg:flex-1 lg:basis-0"
        :class="['border-t-4', columnAccent.idea]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-sm font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.idea }}
          </span>
          <span class="text-sm text-muted">{{ colIdea.length }}</span>
        </header>
        <div v-if="!props.readOnly && composerOpen" class="px-2 pb-2">
          <form
            class="rounded-md bg-[color:var(--color-surface)] p-2 shadow-sm ring-1 ring-brand/30"
            @submit.prevent="submitComposer"
          >
            <input
              ref="composerInputRef"
              v-model="draftTitle"
              type="text"
              placeholder="Task title"
              class="w-full rounded border border-[color:var(--color-rule)] px-2 py-1 text-md outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              @keydown.escape.prevent="cancelComposer"
            />
            <div class="mt-2 flex justify-end gap-1">
              <button
                type="button"
                class="rounded px-2 py-1 text-sm text-muted hover:bg-[color:var(--color-surface-2)]"
                @click="cancelComposer"
              >
                Cancel
              </button>
              <button
                type="submit"
                :disabled="!draftTitle.trim()"
                class="rounded bg-brand px-2 py-1 text-sm font-medium text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Add
              </button>
            </div>
            <p v-if="createError" class="mt-1 text-sm text-red-600">{{ createError }}</p>
          </form>
        </div>
        <div v-auto-animate="polished" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colIdea"
            :key="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
          <p
            v-if="colIdea.length === 0"
            class="px-1 pb-1 text-center text-sm italic text-slate-400"
          >
            No tasks
          </p>
        </div>
      </section>

      <!-- Agreed -->
      <section
        class="flex flex-col rounded-lg bg-[color:var(--color-surface-2)]/70 ring-1 ring-[color:var(--color-rule)] lg:min-w-[12rem] lg:flex-1 lg:basis-0"
        :class="['border-t-4', columnAccent.agreed]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-sm font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.agreed }}
          </span>
          <span class="text-sm text-muted">{{ colAgreed.length }}</span>
        </header>
        <div v-auto-animate="polished" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colAgreed"
            :key="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
          <p
            v-if="colAgreed.length === 0"
            class="px-1 pb-1 text-center text-sm italic text-slate-400"
          >
            No tasks
          </p>
        </div>
      </section>

      <!-- In progress -->
      <section
        class="flex flex-col rounded-lg bg-[color:var(--color-surface-2)]/70 ring-1 ring-[color:var(--color-rule)] lg:min-w-[12rem] lg:flex-1 lg:basis-0"
        :class="['border-t-4', columnAccent.in_progress]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-sm font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.in_progress }}
          </span>
          <span class="text-sm text-muted">{{ colInProgress.length }}</span>
        </header>
        <div v-auto-animate="polished" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colInProgress"
            :key="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
          <p
            v-if="colInProgress.length === 0"
            class="px-1 pb-1 text-center text-sm italic text-slate-400"
          >
            No tasks
          </p>
        </div>
      </section>

      <!-- Review -->
      <section
        class="flex flex-col rounded-lg bg-[color:var(--color-surface-2)]/70 ring-1 ring-[color:var(--color-rule)] lg:min-w-[12rem] lg:flex-1 lg:basis-0"
        :class="['border-t-4', columnAccent.review]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-sm font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.review }}
          </span>
          <span class="text-sm text-muted">{{ colReview.length }}</span>
        </header>
        <div v-auto-animate="polished" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colReview"
            :key="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
          <p
            v-if="colReview.length === 0"
            class="px-1 pb-1 text-center text-sm italic text-slate-400"
          >
            No tasks
          </p>
        </div>
      </section>

      <!-- Done -->
      <section
        class="flex flex-col rounded-lg bg-[color:var(--color-surface-2)]/70 ring-1 ring-[color:var(--color-rule)] lg:min-w-[12rem] lg:flex-1 lg:basis-0"
        :class="['border-t-4', columnAccent.done]"
      >
        <header class="flex shrink-0 items-center justify-between px-3 py-2">
          <span class="text-sm font-semibold uppercase tracking-wider text-muted">
            {{ TASK_STATUS_LABELS.done }}
          </span>
          <span class="text-sm text-muted">{{ colDone.length }}</span>
        </header>
        <div v-auto-animate="polished" class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3">
          <TaskCard
            v-for="task in colDone"
            :key="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
          <p
            v-if="colDone.length === 0"
            class="px-1 pb-1 text-center text-sm italic text-slate-400"
          >
            No tasks
          </p>
        </div>
      </section>
    </div>
  </div>
</template>
