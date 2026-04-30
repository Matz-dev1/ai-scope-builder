<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatDistanceToNow } from 'date-fns'
import {
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  useTasksStore,
  type TaskPriority,
  type TaskStatus,
} from '@/stores/tasks'
import type { Json } from '@/lib/types'
import RichEditor from '@/components/ui/RichEditor.vue'
import CommentThread from '@/components/comments/CommentThread.vue'
import FileDropzone from '@/components/ui/FileDropzone.vue'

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

/** The task being viewed. Reactive — kanban edits propagate in real time. */
const task = computed(() => tasks.list.find((t) => t.id === props.taskId) ?? null)

/** Local drafts. Synced from `task` on change; debounced back into the store. */
const titleDraft = ref('')
const descriptionDraft = ref<object | null>(null)

/** Track which task we're currently editing so we don't push stale drafts
 * back into the store after the drawer switches to a different task. */
const driverTaskId = ref<string | null>(null)
let saveTimer: ReturnType<typeof setTimeout> | null = null

watch(
  task,
  (next) => {
    if (!next) {
      driverTaskId.value = null
      return
    }
    if (driverTaskId.value !== next.id) {
      // Hydrate drafts from the canonical row.
      titleDraft.value = next.title
      descriptionDraft.value = (next.description as object | null) ?? null
      driverTaskId.value = next.id
    }
  },
  { immediate: true },
)

function scheduleSave(patch: { title?: string; description?: object | null }) {
  const id = driverTaskId.value
  if (!id) return
  if (saveTimer) clearTimeout(saveTimer)
  // Tiptap emits the doc as a generic `object`; the store column is the
  // stricter `Json` union. Cast at the boundary — Tiptap docs are valid JSON.
  const persisted = patch as { title?: string; description?: Json | null }
  saveTimer = setTimeout(() => {
    tasks
      .updateField(id, persisted)
      .catch((err) => console.error('[task-detail] save failed:', err))
  }, 600)
}

watch(titleDraft, (next) => {
  if (!task.value || task.value.title === next) return
  scheduleSave({ title: next.trim() || 'Untitled' })
})

watch(descriptionDraft, (next) => {
  if (!task.value) return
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

const updatedRel = computed(() =>
  task.value ? formatDistanceToNow(new Date(task.value.updated_at), { addSuffix: true }) : '',
)

// Close on Esc, but only if focus isn't inside a contentEditable region
// (i.e. don't fight the Tiptap key handlers).
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  const target = e.target as HTMLElement | null
  if (target?.isContentEditable) return
  emit('close')
}

const PRIORITIES: { value: TaskPriority; label: string; class: string }[] = [
  { value: 'low', label: 'Low', class: 'bg-slate-300' },
  { value: 'medium', label: 'Medium', class: 'bg-amber-400' },
  { value: 'high', label: 'High', class: 'bg-red-500' },
]
</script>

<template>
  <Teleport to="body">
    <!-- Backdrop on its own positioned layer. backdrop-blur removed —
         it creates its own stacking context that competes with the drawer
         and was eating pointer events. Plain dim is fine. -->
    <div
      v-if="task"
      class="fixed inset-0 z-40 bg-slate-900/30"
      aria-hidden="true"
      @click="emit('close')"
    />
    <!-- Drawer on a higher z-layer, anchored to the right of the viewport.
         Does NOT contain the backdrop, so there is no parent-child
         stacking ambiguity. -->
    <aside
      v-if="task"
      class="fixed top-0 right-0 z-50 flex h-full w-full max-w-xl flex-col bg-white shadow-2xl"
      role="dialog"
      aria-modal="true"
      @keydown="onKeydown"
    >
      <div class="flex h-full flex-col">
        <header
          class="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3"
        >
          <p class="text-xs uppercase tracking-wider text-muted">Task</p>
          <button
            type="button"
            class="rounded-md p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
            aria-label="Close"
            @click="emit('close')"
          >
            ×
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
          <dl class="grid grid-cols-[6rem_1fr] items-center gap-y-3 text-sm">
            <dt class="text-muted">Status</dt>
            <dd class="flex flex-wrap gap-1">
              <button
                v-for="s in TASK_STATUSES"
                :key="s"
                type="button"
                :disabled="props.readOnly"
                class="rounded-full border px-2 py-0.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-60"
                :class="
                  task.status === s
                    ? 'border-brand bg-brand text-white'
                    : 'border-slate-300 text-muted enabled:hover:bg-slate-100'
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
                class="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-60"
                :class="
                  task.priority === p.value
                    ? 'border-brand bg-brand/10 text-brand'
                    : 'border-slate-300 text-muted enabled:hover:bg-slate-100'
                "
                @click="setPriority(p.value)"
              >
                <span class="size-2 rounded-full" :class="p.class" aria-hidden="true" />
                {{ p.label }}
              </button>
            </dd>

            <dt class="text-muted">Updated</dt>
            <dd class="text-xs text-muted">{{ updatedRel }}</dd>
          </dl>

          <!-- Description -->
          <div>
            <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
              Description
            </p>
            <RichEditor
              v-model="descriptionDraft"
              :editable="!props.readOnly"
              :minimal="props.readOnly"
              placeholder="Notes, requirements, acceptance criteria…"
            />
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
