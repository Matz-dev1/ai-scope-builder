<script setup lang="ts">
/**
 * Single kanban card. Status is conveyed by the card's background
 * tint — much more visible at a glance than the previous priority
 * dot, especially when cards are dragged across columns or rendered
 * outside their kanban context (e.g. in a TaskEmbed).
 *
 * Priority is intentionally not shown on the card anymore. It's only
 * really needed when triaging a single task and is fully editable in
 * the TaskDetail drawer; cluttering the card with a dot for every
 * one of three values trades signal for noise.
 *
 * Assignee initial chip + due-date pill ARE shown on the card — both
 * are scannable signals when looking down the kanban for "what's
 * mine" or "what's overdue". Assignee shows the first letter of
 * either display_name or email; full name on hover via title.
 */
import { computed, onMounted } from 'vue'
import type { Task, TaskStatus } from '@/stores/tasks'
import { useMembersStore } from '@/stores/members'

const props = withDefaults(defineProps<{ task: Task; readOnly?: boolean }>(), { readOnly: false })
const emit = defineEmits<{ open: [id: string]; remove: [id: string] }>()

const members = useMembersStore()

// We don't load members here — TaskList and TaskDetail already do.
// Just react to whatever's in the cache; if it's empty, the chip
// silently falls back to no chip.
onMounted(() => {
  if (members.listFor(props.task.workspace_id).length === 0) {
    members.loadByWorkspace(props.task.workspace_id).catch(() => {
      // Best-effort — failure here is non-fatal; the chip just won't show.
    })
  }
})

const assigneeMember = computed(() => {
  const id = props.task.assignee_id
  if (!id) return null
  return members.listFor(props.task.workspace_id).find((m) => m.user_id === id) ?? null
})

const assigneeLabel = computed(() => {
  const m = assigneeMember.value
  if (!m) return null
  return m.display_name?.trim() || m.email
})

const assigneeInitial = computed(() => {
  const label = assigneeLabel.value
  if (!label) return ''
  return label[0]?.toUpperCase() ?? ''
})

// Stable color per assignee — cheap hash on user_id.
const ASSIGNEE_PALETTE = [
  'bg-purple-500/20 text-purple-300 ring-1 ring-purple-400/20',
  'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/20',
  'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/20',
  'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/20',
  'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/20',
  'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/20',
]
const assigneeColor = computed(() => {
  const id = assigneeMember.value?.user_id
  if (!id) return ASSIGNEE_PALETTE[0]
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return ASSIGNEE_PALETTE[h % ASSIGNEE_PALETTE.length]
})

// Due-date label: short pill with hue based on lateness. Hidden on
// done tasks since the deadline doesn't matter once it's shipped.
const dueLabel = computed<string | null>(() => {
  const at = props.task.due_at
  if (!at) return null
  const due = new Date(at)
  if (isNaN(due.getTime())) return null
  const now = new Date()
  const diffMs = due.getTime() - now.getTime()
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24))
  if (diffMs < 0) return 'Overdue'
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Tomorrow'
  if (diffDays > 1 && diffDays <= 7) return `${diffDays}d`
  return due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
})

const isOverdue = computed(() => {
  const at = props.task.due_at
  if (!at) return false
  return new Date(at).getTime() < Date.now()
})

const showDuePill = computed(() => dueLabel.value !== null && props.task.status !== 'done')

// Uniform dark surface for every card so the task title text reads
// identically regardless of column. Status differentiation comes
// from a colored border (one hue per column) plus the matching
// hover ring. Done is NOT dimmed — title text needs to read the
// same brightness as every other column per the user's preference.
const STATUS_STYLE: Record<TaskStatus, string> = {
  idea: 'bg-[color:var(--color-surface)] border-cyan-500/30 hover:ring-cyan-500/50 hover:border-cyan-500/50',
  agreed:
    'bg-[color:var(--color-surface)] border-blue-500/30 hover:ring-blue-500/50 hover:border-blue-500/50',
  in_progress:
    'bg-[color:var(--color-surface)] border-amber-500/30 hover:ring-amber-500/50 hover:border-amber-500/50',
  review:
    'bg-[color:var(--color-surface)] border-purple-500/30 hover:ring-purple-500/50 hover:border-purple-500/50',
  done: 'bg-[color:var(--color-surface)] border-emerald-500/30 hover:ring-emerald-500/50 hover:border-emerald-500/50',
}

const cardClass = computed(() => STATUS_STYLE[props.task.status])
</script>

<template>
  <div
    class="group flex cursor-pointer flex-col gap-2 rounded-lg border p-3 text-md transition-all duration-200 hover:ring-1"
    :class="cardClass"
    @click="emit('open', task.id)"
  >
    <div class="flex items-start gap-2">
      <p class="min-w-0 flex-1 break-words text-ink">{{ task.title }}</p>
      <button
        v-if="!props.readOnly"
        type="button"
        class="rounded p-0.5 text-muted opacity-0 transition hover:bg-[color:var(--color-surface)]/70 hover:text-red-600 group-hover:opacity-100"
        aria-label="Delete task"
        title="Delete task"
        @click.stop="emit('remove', task.id)"
      >
        ×
      </button>
    </div>

    <!-- Meta row — always rendered (with invisible spacer placeholders
         when due / assignee are missing) so every card in a column
         has the same height. Real values show as a pill / initial
         chip; missing values reserve the same vertical footprint
         silently. -->
    <div class="flex items-center gap-1.5">
      <span
        v-if="showDuePill"
        class="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
        :class="
          isOverdue
            ? 'bg-red-500/12 text-red-400 ring-1 ring-red-400/20'
            : 'bg-white/[0.04] text-muted ring-1 ring-white/[0.06]'
        "
        :title="task.due_at ? `Due ${new Date(task.due_at).toLocaleString()}` : ''"
      >
        {{ dueLabel }}
      </span>
      <span
        v-else
        class="px-1.5 py-0.5 text-[10px] font-medium opacity-0 select-none"
        aria-hidden="true"
      >
        &nbsp;
      </span>
      <span
        v-if="assigneeLabel"
        class="ml-auto flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold"
        :class="assigneeColor"
        :title="`Assigned to ${assigneeLabel}`"
      >
        {{ assigneeInitial }}
      </span>
      <span v-else class="ml-auto size-5 shrink-0" aria-hidden="true" />
    </div>
  </div>
</template>
