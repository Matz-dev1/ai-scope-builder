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

/** Description editor is in view-mode by default — the description
 * shows as a rendered preview, click Edit to switch to the toolbar
 * editor. Same UX pattern as Notion/Confluence task descriptions. */
const descriptionEditing = ref(false)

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

          <!-- Description editor — uses the same bare/page-canvas mode
               as Pages. That gives task descriptions the slash command,
               3-dot block menu, drag handle, @mentions, page-link
               picker, code blocks, todo lists, etc. — i.e. everything
               a Notion-style page can do. The view (read-only) state
               also renders bare so the layout doesn't jump between
               edit and view, just the affordances disappear. -->
          <div>
            <div class="mb-2 flex items-center justify-between">
              <p class="text-xs font-semibold uppercase tracking-wider text-muted">Description</p>
              <button
                v-if="!props.readOnly && !descriptionEditing"
                type="button"
                class="text-xs font-medium text-brand transition hover:underline"
                @click="startEdit"
              >
                {{ descriptionEmpty ? '+ Add' : 'Edit' }}
              </button>
              <button
                v-else-if="!props.readOnly && descriptionEditing"
                type="button"
                class="text-xs font-medium text-brand transition hover:underline"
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
              class="rounded-md border border-dashed border-slate-200 px-3 py-3 text-sm italic text-muted"
            >
              No description yet.
            </p>

            <!-- View — rendered preview, same bare styling as edit.
                 editable=false hides the drag handle and block menu
                 automatically (they only mount when editor.isEditable).
                 px-10 matches edit mode for consistent gutter. -->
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
