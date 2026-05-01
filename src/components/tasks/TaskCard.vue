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
 */
import { computed } from 'vue'
import type { Task, TaskStatus } from '@/stores/tasks'

const props = withDefaults(defineProps<{ task: Task; readOnly?: boolean }>(), { readOnly: false })
const emit = defineEmits<{ open: [id: string]; remove: [id: string] }>()

// Per-status palette. Background is a soft tint, border a slightly
// stronger version of the same hue, and the hover ring uses the same
// hue as the column accent. Done is intentionally muted — finished
// work shouldn't visually compete with active work.
const STATUS_STYLE: Record<TaskStatus, string> = {
  idea: 'bg-slate-50 border-slate-200 hover:ring-slate-400',
  agreed: 'bg-blue-50 border-blue-200 hover:ring-blue-400',
  in_progress: 'bg-amber-50 border-amber-200 hover:ring-amber-400',
  review: 'bg-purple-50 border-purple-200 hover:ring-purple-400',
  done: 'bg-emerald-50 border-emerald-200 hover:ring-emerald-400 opacity-80',
}

const cardClass = computed(() => STATUS_STYLE[props.task.status])
</script>

<template>
  <div
    class="group flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm shadow-sm transition hover:shadow hover:ring-2"
    :class="cardClass"
    @click="emit('open', task.id)"
  >
    <p class="min-w-0 flex-1 break-words text-ink">{{ task.title }}</p>
    <button
      v-if="!props.readOnly"
      type="button"
      class="rounded p-0.5 text-muted opacity-0 transition hover:bg-white/70 hover:text-red-600 group-hover:opacity-100"
      aria-label="Delete task"
      title="Delete task"
      @click.stop="emit('remove', task.id)"
    >
      ×
    </button>
  </div>
</template>
