<script setup lang="ts">
/**
 * NodeView for the `taskEmbed` block — Notion's "linked database"
 * pattern. Renders a compact, read-only kanban of all tasks in the
 * referenced workspace, columns by status.
 *
 * Reactive on the tasks store, so the embed reflects realtime updates
 * without re-saving the host page. We don't load tasks here; the
 * Tasks section / WorkspaceView already calls loadByWorkspace, and
 * realtime keeps the cache fresh while a workspace is open. If the
 * embed is rendered before that happens (e.g. someone deep-links to a
 * page first), we trigger a one-shot load on mount.
 *
 * Click on a task → routes to the Tasks section so the user can open
 * its detail drawer there. We deliberately don't reach into the
 * drawer state from here — keeps the embed self-contained and
 * decoupled from WorkspaceView.
 */
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NodeViewWrapper } from '@tiptap/vue-3'
import {
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  useTasksStore,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from '@/stores/tasks'

// Tiptap NodeViewProps — only the node attrs are consumed.
const props = defineProps<{
  node: { attrs: { workspaceId: string | null } }
}>()

const route = useRoute()
const router = useRouter()
const tasks = useTasksStore()

const workspaceId = computed(
  () => props.node.attrs.workspaceId ?? String(route.params.id ?? '') ?? '',
)

const columns = computed(() => {
  const wsId = workspaceId.value
  const buckets = new Map<TaskStatus, Task[]>()
  for (const status of TASK_STATUSES) buckets.set(status, [])
  for (const t of tasks.list) {
    if (t.workspace_id !== wsId) continue
    buckets.get(t.status)?.push(t)
  }
  // Stable order inside each column matches the canonical list order.
  return TASK_STATUSES.map((status) => ({
    status,
    label: TASK_STATUS_LABELS[status],
    items: (buckets.get(status) ?? []).slice().sort((a, b) => a.position - b.position),
  }))
})

const totalCount = computed(() => columns.value.reduce((sum, col) => sum + col.items.length, 0))

const PRIORITY_DOT: Record<TaskPriority, string> = {
  low: 'bg-slate-300',
  medium: 'bg-amber-400',
  high: 'bg-red-500',
}

function openTasksSection() {
  if (!workspaceId.value) return
  router.replace({
    name: 'workspace-section',
    params: { id: workspaceId.value, section: 'tasks' },
  })
}

onMounted(() => {
  // Lazy-load if the store hasn't been populated yet (e.g. user
  // landed directly on a Pages URL that contains an embed).
  if (workspaceId.value && tasks.workspaceId !== workspaceId.value) {
    tasks.loadByWorkspace(workspaceId.value).catch((e) => {
      console.error('[TaskEmbedView] loadByWorkspace failed', e)
    })
  }
})
</script>

<template>
  <NodeViewWrapper as="div" class="my-4 select-none">
    <div
      class="overflow-hidden rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)]"
    >
      <!-- Header -->
      <div
        class="flex items-center justify-between border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-2"
      >
        <div class="flex items-center gap-2">
          <span aria-hidden="true">📋</span>
          <span class="text-md font-semibold text-ink">Tasks</span>
          <span
            class="rounded-full bg-[color:var(--color-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-muted"
          >
            {{ totalCount }}
          </span>
        </div>
        <button
          type="button"
          class="text-sm font-medium text-brand transition hover:underline"
          @click="openTasksSection"
        >
          Open in Tasks →
        </button>
      </div>

      <!-- Columns -->
      <div class="grid grid-cols-5 gap-2 p-2">
        <div
          v-for="col in columns"
          :key="col.status"
          class="flex flex-col gap-1 rounded-md bg-[color:var(--color-surface)] p-2 ring-1 ring-[color:var(--color-rule)]"
        >
          <p
            class="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-muted"
          >
            <span>{{ col.label }}</span>
            <span>{{ col.items.length }}</span>
          </p>
          <div
            v-if="col.items.length === 0"
            class="rounded border border-dashed border-[color:var(--color-rule)] px-2 py-1 text-[11px] italic text-slate-400"
          >
            Empty
          </div>
          <div
            v-for="t in col.items"
            v-else-if="col.items.length > 0"
            :key="t.id"
            class="flex items-start gap-1.5 rounded border border-[color:var(--color-rule)] px-2 py-1 text-sm leading-tight text-ink"
          >
            <span
              class="mt-1 size-1.5 shrink-0 rounded-full"
              :class="PRIORITY_DOT[t.priority]"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 break-words">{{ t.title }}</span>
          </div>
        </div>
      </div>
    </div>
  </NodeViewWrapper>
</template>
