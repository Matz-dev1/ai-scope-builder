<script setup lang="ts">
/**
 * Suggestion popup shown when the user types `/` inside a Tiptap
 * editor configured with our SlashCommand extension. Mirrors
 * MentionList's keyboard-nav contract so RichEditor can re-use the
 * same render flow.
 *
 * Each item carries its own command — the popup just calls it with
 * the editor + range Tiptap hands us at insertion time. Keeps the
 * extension config dumb and pushes block-insertion logic into the
 * SlashCommand items table.
 */
import { ref, watch } from 'vue'
import type { SlashItem } from '@/components/ui/SlashCommand'

const props = defineProps<{
  items: SlashItem[]
  command: (item: SlashItem) => void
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
  props.command(item)
}

defineExpose({
  onKeyDown(event: KeyboardEvent) {
    if (props.items.length === 0) return false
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
    class="flex w-72 max-w-[18rem] flex-col overflow-hidden rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] shadow-lg"
  >
    <p v-if="items.length === 0" class="px-3 py-2 text-xs italic text-muted">No matches</p>
    <button
      v-for="(item, index) in items"
      :key="item.id"
      type="button"
      class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition"
      :class="
        index === selected
          ? 'bg-brand/10 text-brand'
          : 'text-ink hover:bg-[color:var(--color-surface-2)]'
      "
      @mouseenter="selected = index"
      @click="pick(index)"
    >
      <span
        class="flex size-8 shrink-0 items-center justify-center rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] text-base font-semibold text-ink"
        aria-hidden="true"
      >
        {{ item.icon }}
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate font-medium">{{ item.title }}</span>
        <span class="block truncate text-xs text-muted">{{ item.description }}</span>
      </span>
    </button>
  </div>
</template>
