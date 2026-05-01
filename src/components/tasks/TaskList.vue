<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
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

/**
 * Local kanban model: one array per status. vue-draggable-plus binds each
 * column directly to columns[status]. After any drag we recompute desired
 * positions and persist via tasks.persistOrdering().
 */
type ColumnMap = Record<TaskStatus, Task[]>

function emptyColumns(): ColumnMap {
  return {
    idea: [],
    agreed: [],
    in_progress: [],
    review: [],
    done: [],
  }
}

const columns = ref<ColumnMap>(emptyColumns())
const persisting = ref(false)

/** Rebuild columns from the store list. Called whenever the store changes. */
function syncColumns() {
  const next = emptyColumns()
  for (const t of tasks.list) next[t.status].push(t)
  for (const status of TASK_STATUSES) {
    next[status].sort((a, b) => a.position - b.position)
  }
  columns.value = next
}

// tasks.list is a shallowRef in the store — reassignments fire this
// watcher. We don't need deep:true (mutations always go through the
// store and reassign).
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
    // Keep the composer open so the user can rapid-fire add multiple tasks.
    nextTick(() => composerInputRef.value?.focus())
  } catch (err) {
    createError.value = err instanceof Error ? err.message : 'Failed to create task'
  }
}

// ---------- drag-drop ----------
//
// Use the DOM as the source of truth on drag end. The previous version
// read columns.value (the v-model state), which had subtle reactivity
// gaps with cross-column moves — vue-draggable-plus mutates the
// in-place arrays during drag, but the dynamic v-model="columns[status]"
// binding wasn't propagating both source-and-target updates reliably,
// so cross-column drops looked like nothing happened.
//
// Reading the DOM after Sortable has finished its move is bulletproof:
// each <section> carries data-column-status, each TaskCard carries
// data-task-id, and we walk those to compute (id, status, position) for
// every task. persistOrdering filters down to rows that actually changed.

const kanbanRef = ref<HTMLElement | null>(null)

interface SortableEndEvent {
  item?: HTMLElement
  from?: HTMLElement
  to?: HTMLElement
  oldIndex?: number
  newIndex?: number
}

async function onDragEnd(_e: SortableEndEvent) {
  if (persisting.value) return
  if (!kanbanRef.value) return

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
          <span class="text-xs text-muted">{{ columns[status].length }}</span>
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

        <!-- group is the simple string form — same name on every column
             means cross-column drops are allowed. The object form
             ({name, pull, put}) was equivalent in theory but had
             subtle reactivity issues with v-model="columns[status]"
             on cross-list moves; the DOM-based onDragEnd handles
             ordering regardless. -->
        <VueDraggable
          v-model="columns[status]"
          group="asb-tasks-board"
          :animation="150"
          :disabled="props.readOnly"
          ghost-class="opacity-50"
          chosen-class="ring-2 ring-brand"
          class="flex min-h-12 flex-1 flex-col gap-2 px-2 pb-3"
          @end="onDragEnd"
        >
          <TaskCard
            v-for="task in columns[status]"
            :key="task.id"
            :data-task-id="task.id"
            :task="task"
            :read-only="props.readOnly"
            @open="(id) => emit('open', id)"
            @remove="onRemove"
          />
        </VueDraggable>

        <p
          v-if="columns[status].length === 0"
          class="pointer-events-none px-3 pb-3 text-center text-xs italic text-muted"
        >
          Drop tasks here
        </p>
      </section>
    </div>
  </div>
</template>
