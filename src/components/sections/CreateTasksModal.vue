<script setup lang="ts">
/**
 * CreateTasksModal — review screen for the AI's "create tasks from
 * this discussion" action.
 *
 * Lifecycle:
 *   - opens with `props.open = true` and a `sourceMessageId`
 *   - on open: calls aiMessages.proposeTasks(); shows a spinner.
 *   - once tasks come back: each row is editable + checkbox-toggled.
 *   - "Create N tasks" button: bulk create via tasks.create() +
 *     tasks.updateField() for the description; emits 'created' with
 *     the count, then 'close'.
 *
 * No realtime bookkeeping needed — tasks the freelancer just created
 * arrive on the kanban via the existing tasks-realtime channel.
 */
import { ref, computed, watch } from 'vue'
import { useAiMessagesStore, type AiScope } from '@/stores/aiMessages'
import { useTasksStore } from '@/stores/tasks'
import { polished } from '@/lib/animate'

const props = defineProps<{
  open: boolean
  workspaceId: string
  scope: AiScope
  sourceMessageId: string | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'created', count: number): void
}>()

const aiMessages = useAiMessagesStore()
const tasks = useTasksStore()

interface Row {
  title: string
  description: string
  selected: boolean
}

const rows = ref<Row[]>([])
const loading = ref(false)
const errorMsg = ref('')
const creating = ref(false)

const selectedCount = computed(() => rows.value.filter((r) => r.selected).length)

/**
 * Track which (open + sourceMessageId) combination we last loaded
 * tasks for, so that re-opening the modal with the same source
 * message doesn't refetch and discard the user's edits.
 *
 * Previous code watched `[props.open, props.sourceMessageId]` as
 * an array literal — that returns a fresh array each tick so the
 * watcher fired on every reactive churn, including the close→open
 * cycle, and re-ran proposeTasks() against the same source. Any
 * checkbox toggles or title tweaks the user had made were wiped.
 *
 * Now we only refetch when the modal transitions from closed→open,
 * AND the sourceMessageId differs from the one we last loaded for.
 * Switching to a different source message (rare but possible if
 * the AI thread caller picks a different bubble) still triggers a
 * fresh load.
 */
const lastLoadedSource = ref<string | null>(null)

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    const src = props.sourceMessageId
    if (!src) return
    // Same source as last load → keep the user's edits intact.
    if (lastLoadedSource.value === src && rows.value.length > 0) return

    rows.value = []
    errorMsg.value = ''
    loading.value = true
    lastLoadedSource.value = src
    try {
      const result = await aiMessages.proposeTasks(props.workspaceId, props.scope, src)
      // Guard against a race where the modal was closed (or source
      // changed) while the request was in flight. Without this the
      // late response would re-populate rows on a closed modal /
      // overwrite the user's edits on the new source.
      if (!props.open || props.sourceMessageId !== src) return
      rows.value = result.tasks.map((t) => ({
        title: t.title,
        description: t.description,
        selected: true,
      }))
    } catch (err) {
      if (lastLoadedSource.value !== src) return
      errorMsg.value = err instanceof Error ? err.message : 'AI request failed'
    } finally {
      if (lastLoadedSource.value === src) loading.value = false
    }
  },
  { immediate: true },
)

async function onCreate() {
  if (creating.value || selectedCount.value === 0) return
  creating.value = true
  errorMsg.value = ''
  let created = 0
  try {
    for (const row of rows.value) {
      if (!row.selected) continue
      const title = row.title.trim()
      if (!title) continue
      const newTask = await tasks.create({ workspaceId: props.workspaceId, title })
      if (row.description.trim()) {
        // Wrap the description text in a minimal Tiptap doc so the
        // existing TaskDetail editor can render + edit it without
        // any extra coercion.
        const desc = {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: row.description.trim() }] },
          ],
        }
        await tasks.updateField(newTask.id, { description: desc })
      }
      created += 1
    }
    emit('created', created)
    emit('close')
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Failed to create tasks'
  } finally {
    creating.value = false
  }
}

function onCancel() {
  if (creating.value) return
  emit('close')
}
</script>

<template>
  <div
    v-if="props.open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4"
    role="dialog"
    aria-modal="true"
    aria-label="Create tasks from discussion"
    @click.self="onCancel"
  >
    <div
      class="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-[color:var(--color-surface)] shadow-xl"
    >
      <header
        class="flex items-center justify-between border-b border-[color:var(--color-rule)] px-5 py-3"
      >
        <h2 class="text-base font-semibold text-ink">Create tasks from this discussion</h2>
        <button
          type="button"
          class="rounded-md p-1 text-muted hover:bg-[color:var(--color-surface-2)] hover:text-ink"
          aria-label="Close"
          @click="onCancel"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" class="size-5" aria-hidden="true">
            <path
              d="M6.225 4.811a1 1 0 0 0-1.414 1.414L8.586 10l-3.775 3.775a1 1 0 1 0 1.414 1.414L10 11.414l3.775 3.775a1 1 0 0 0 1.414-1.414L11.414 10l3.775-3.775a1 1 0 0 0-1.414-1.414L10 8.586 6.225 4.811Z"
            />
          </svg>
        </button>
      </header>

      <div class="flex flex-1 flex-col overflow-y-auto px-5 py-4">
        <p v-if="loading" class="my-8 text-center text-md italic text-muted">
          Asking the AI to draft tasks…
        </p>

        <p
          v-else-if="errorMsg"
          class="rounded-md bg-red-50 px-3 py-2 text-md text-red-700 ring-1 ring-red-200"
        >
          {{ errorMsg }}
        </p>

        <p v-else-if="rows.length === 0" class="my-8 text-center text-md italic text-muted">
          The AI didn't propose any tasks. Try a different message or refine the discussion first.
        </p>

        <div v-else v-auto-animate="polished" class="space-y-3">
          <p class="text-sm text-muted">
            Review the proposed tasks. Edit the title, untick rows you don't want, and click
            <strong>Create</strong> to add them to the board.
          </p>
          <div
            v-for="(row, i) in rows"
            :key="i"
            class="flex gap-3 rounded-lg border border-[color:var(--color-rule)] p-3"
            :class="
              row.selected
                ? 'bg-[color:var(--color-surface)]'
                : 'bg-[color:var(--color-surface-2)] opacity-60'
            "
          >
            <input
              :id="`row-${i}`"
              v-model="row.selected"
              type="checkbox"
              class="mt-1 size-4 rounded border-[color:var(--color-rule)] text-brand focus:ring-brand"
            />
            <div class="min-w-0 flex-1">
              <input
                v-model="row.title"
                type="text"
                class="w-full rounded-md border border-[color:var(--color-rule)] px-2 py-1 text-md font-medium text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                placeholder="Task title"
              />
              <textarea
                v-model="row.description"
                rows="2"
                class="mt-2 w-full resize-y rounded-md border border-[color:var(--color-rule)] px-2 py-1 text-sm text-muted outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                placeholder="Description (optional)"
              />
            </div>
          </div>
        </div>
      </div>

      <footer
        class="flex items-center justify-end gap-2 border-t border-[color:var(--color-rule)] px-5 py-3"
      >
        <button
          type="button"
          class="rounded-md border border-[color:var(--color-rule)] px-3 py-1.5 text-md text-muted transition hover:bg-[color:var(--color-surface-2)]"
          :disabled="creating"
          @click="onCancel"
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn-primary px-3 py-1.5 text-md"
          :disabled="creating || loading || selectedCount === 0"
          @click="onCreate"
        >
          {{
            creating
              ? 'Creating…'
              : selectedCount === 0
                ? 'Create'
                : `Create ${selectedCount} task${selectedCount === 1 ? '' : 's'}`
          }}
        </button>
      </footer>
    </div>
  </div>
</template>
