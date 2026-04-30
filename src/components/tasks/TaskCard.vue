<script setup lang="ts">
import { computed } from 'vue'
import type { Task, TaskPriority } from '@/stores/tasks'

const props = withDefaults(defineProps<{ task: Task; readOnly?: boolean }>(), { readOnly: false })
const emit = defineEmits<{ open: [id: string]; remove: [id: string] }>()

const PRIORITY_DOT: Record<TaskPriority, { class: string; label: string }> = {
  low: { class: 'bg-slate-300', label: 'Low priority' },
  medium: { class: 'bg-amber-400', label: 'Medium priority' },
  high: { class: 'bg-red-500', label: 'High priority' },
}

const dot = computed(() => PRIORITY_DOT[props.task.priority])
</script>

<template>
  <div
    class="group flex cursor-pointer items-start gap-2 rounded-md bg-white p-2.5 text-sm shadow-sm ring-1 ring-slate-200 transition hover:ring-brand"
    @click="emit('open', task.id)"
  >
    <span
      class="mt-1 size-2 shrink-0 rounded-full"
      :class="dot.class"
      :title="dot.label"
      aria-hidden="true"
    />
    <p class="min-w-0 flex-1 break-words text-ink">{{ task.title }}</p>
    <button
      v-if="!props.readOnly"
      type="button"
      class="rounded p-0.5 text-muted opacity-0 transition hover:bg-slate-100 hover:text-red-600 group-hover:opacity-100"
      aria-label="Delete task"
      title="Delete task"
      @click.stop="emit('remove', task.id)"
    >
      ×
    </button>
  </div>
</template>
