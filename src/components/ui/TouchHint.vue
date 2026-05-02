<script setup lang="ts">
/**
 * Tiny shared "Best on desktop" callout. Renders only when the
 * device has a coarse pointer (touch). Used to signal that a
 * specific feature (region-pin drawing, image lightbox pan,
 * Tiptap drag-handle reordering) needs a real cursor — without
 * blanket-hiding the feature for every touch user.
 *
 * Wrapping in matchMedia means it's purely a CSS-media-query
 * check, no event listeners, no resize handler — the hint
 * appears/disappears reactively if the user resizes a window
 * across the breakpoint or plugs in a mouse mid-session.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

withDefaults(defineProps<{ message?: string }>(), {
  message: 'This feature works best on desktop.',
})

const isCoarse = ref(false)
let mq: MediaQueryList | null = null

function update(e: MediaQueryListEvent | MediaQueryList) {
  isCoarse.value = e.matches
}

onMounted(() => {
  if (typeof window === 'undefined' || !window.matchMedia) return
  mq = window.matchMedia('(pointer: coarse)')
  isCoarse.value = mq.matches
  mq.addEventListener('change', update)
})

onBeforeUnmount(() => {
  if (mq) mq.removeEventListener('change', update)
})

const visible = computed(() => isCoarse.value)
</script>

<template>
  <p
    v-if="visible"
    class="rounded-md bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800 ring-1 ring-amber-200"
    role="note"
  >
    {{ message }}
  </p>
</template>
