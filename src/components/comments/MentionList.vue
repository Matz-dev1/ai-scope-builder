<script setup lang="ts">
/**
 * Suggestion popup shown when the user types `@` inside a Tiptap editor
 * configured with the Mention extension. Driven by Tiptap's suggestion
 * plugin via the parent renderer (in RichEditor.vue).
 *
 * Exposed methods (called by Tiptap):
 *   - onKeyDown(event): handle ArrowUp/Down/Enter/Tab. Return true if
 *     consumed, false to let the editor process normally.
 *
 * Renders the items prop as a list of WorkspaceMember-shaped rows.
 */
import { computed, ref, watch } from 'vue'
import type { WorkspaceMember } from '@/stores/members'

const props = defineProps<{
  items: WorkspaceMember[]
  command: (attrs: { id: string; label: string }) => void
}>()

const selected = ref(0)

watch(
  () => props.items,
  () => {
    selected.value = 0
  },
)

function pick(index: number) {
  const item = props.items[index]
  if (!item) return
  // user_id may be null for invitees who haven't signed in yet — fall
  // back to email so the mention still inserts something stable that
  // notifications can resolve.
  const id = item.user_id ?? item.email
  const label = labelFor(item)
  props.command({ id, label })
}

function labelFor(m: WorkspaceMember): string {
  return m.display_name?.trim() || m.email
}

const empty = computed(() => props.items.length === 0)

defineExpose({
  onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowUp') {
      selected.value = (selected.value + props.items.length - 1) % props.items.length
      return true
    }
    if (event.key === 'ArrowDown') {
      selected.value = (selected.value + 1) % props.items.length
      return true
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      pick(selected.value)
      return true
    }
    return false
  },
})
</script>

<template>
  <div
    class="flex max-w-xs flex-col overflow-hidden rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] shadow-md"
  >
    <p v-if="empty" class="px-3 py-2 text-sm italic text-muted">No matches</p>
    <button
      v-for="(item, index) in items"
      :key="(item.user_id ?? item.email) + index"
      type="button"
      class="flex w-full items-center gap-2 px-3 py-2 text-left text-md transition"
      :class="
        index === selected
          ? 'bg-brand/10 text-brand'
          : 'text-ink hover:bg-[color:var(--color-surface-2)]'
      "
      @mouseenter="selected = index"
      @click="pick(index)"
    >
      <span
        class="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-sm font-semibold uppercase"
      >
        {{ (item.display_name ?? item.email).charAt(0) }}
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate font-medium">{{ labelFor(item) }}</span>
        <span class="block truncate text-sm text-muted">
          {{ item.email }}<span v-if="item.is_owner" class="ml-1 text-brand">· owner</span>
        </span>
      </span>
    </button>
  </div>
</template>
