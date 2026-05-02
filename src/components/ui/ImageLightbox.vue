<script setup lang="ts">
/**
 * Fullscreen image viewer with zoom + pan. Opened by clicking an
 * embedded image in the editor (read-only and edit modes alike).
 *
 * Controls
 *  - Mouse wheel       — zoom in/out around the cursor
 *  - +/- buttons       — discrete zoom step
 *  - Drag (when zoomed) — pan around the image
 *  - 100% button or 0  — reset zoom + pan
 *  - Click backdrop    — close
 *  - Esc               — close
 *
 * Implementation: a single CSS transform on the <img> drives both
 * scale and translation. Drag updates tx/ty in pixels; wheel events
 * adjust scale and shift the translation so the point under the
 * cursor stays put (Notion's zoom-around-cursor behavior).
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{
  src: string | null
  alt?: string | null
}>()
const emit = defineEmits<{ close: [] }>()

const scale = ref(1)
const tx = ref(0)
const ty = ref(0)
const imgEl = ref<HTMLImageElement | null>(null)

// Drag state. Only active when scale > 1; otherwise pan would just
// move the centered image off-screen with nothing else to look at.
const dragging = ref(false)
let dragStart = { x: 0, y: 0, tx: 0, ty: 0 }

const MIN_SCALE = 0.25
const MAX_SCALE = 8
const ZOOM_STEP = 1.25

function reset() {
  scale.value = 1
  tx.value = 0
  ty.value = 0
}

/**
 * Zoom around an anchor point in client coordinates. After scaling,
 * shift the translation so the anchor's image-relative position is
 * unchanged — that's what makes wheel-zoom feel "into" the spot
 * under the cursor instead of always recentering.
 */
function zoomAt(anchorX: number, anchorY: number, factor: number) {
  const el = imgEl.value
  if (!el) {
    scale.value = clampScale(scale.value * factor)
    return
  }
  const rect = el.getBoundingClientRect()
  // Anchor in CSS pixels relative to the image's current top-left.
  const px = anchorX - rect.left
  const py = anchorY - rect.top
  const next = clampScale(scale.value * factor)
  const ratio = next / scale.value
  // The anchor point should map to itself after scaling. The shift
  // needed equals (ratio - 1) * px around the anchor.
  tx.value -= (ratio - 1) * (px - rect.width / 2)
  ty.value -= (ratio - 1) * (py - rect.height / 2)
  scale.value = next
  if (scale.value === 1) {
    tx.value = 0
    ty.value = 0
  }
}

function clampScale(s: number) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s))
}

function zoomIn() {
  const r = imgEl.value?.getBoundingClientRect()
  zoomAt((r?.left ?? 0) + (r?.width ?? 0) / 2, (r?.top ?? 0) + (r?.height ?? 0) / 2, ZOOM_STEP)
}

function zoomOut() {
  const r = imgEl.value?.getBoundingClientRect()
  zoomAt((r?.left ?? 0) + (r?.width ?? 0) / 2, (r?.top ?? 0) + (r?.height ?? 0) / 2, 1 / ZOOM_STEP)
}

function onWheel(e: WheelEvent) {
  e.preventDefault()
  const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
  zoomAt(e.clientX, e.clientY, factor)
}

function onMouseDown(e: MouseEvent) {
  if (scale.value <= 1) return
  dragging.value = true
  dragStart = { x: e.clientX, y: e.clientY, tx: tx.value, ty: ty.value }
}

function onMouseMove(e: MouseEvent) {
  if (!dragging.value) return
  tx.value = dragStart.tx + (e.clientX - dragStart.x)
  ty.value = dragStart.ty + (e.clientY - dragStart.y)
}

function onMouseUp() {
  dragging.value = false
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    emit('close')
    return
  }
  if (e.key === '+' || e.key === '=') {
    e.preventDefault()
    zoomIn()
    return
  }
  if (e.key === '-' || e.key === '_') {
    e.preventDefault()
    zoomOut()
    return
  }
  if (e.key === '0') {
    e.preventDefault()
    reset()
  }
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('mouseup', onMouseUp)
  document.addEventListener('mousemove', onMouseMove)
  // Lock body scroll while the lightbox is open. Stash the previous
  // value so we restore it (some hosts already lock scroll for their
  // own reasons).
  document.body.style.overflow = 'hidden'
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('mousemove', onMouseMove)
  document.body.style.overflow = ''
})

// Reset zoom whenever the source changes (e.g. user opens a different
// image in the same lightbox instance).
watch(() => props.src, reset)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="src"
      class="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/90"
      role="dialog"
      aria-modal="true"
      @click.self="emit('close')"
      @wheel.prevent="onWheel"
    >
      <!-- Toolbar (top-right) -->
      <div
        class="absolute right-4 top-4 flex items-center gap-0.5 rounded-lg bg-slate-800/95 p-1 text-sm text-white shadow-xl"
      >
        <button
          type="button"
          class="rounded px-2 py-1 transition hover:bg-[color:var(--color-surface)]/10"
          title="Zoom out (-)"
          @click="zoomOut"
        >
          −
        </button>
        <span class="px-2 text-xs tabular-nums text-white/70">{{ Math.round(scale * 100) }}%</span>
        <button
          type="button"
          class="rounded px-2 py-1 transition hover:bg-[color:var(--color-surface)]/10"
          title="Zoom in (+)"
          @click="zoomIn"
        >
          +
        </button>
        <span aria-hidden="true" class="mx-1 h-4 w-px bg-[color:var(--color-surface)]/20" />
        <button
          type="button"
          class="rounded px-2 py-1 text-xs transition hover:bg-[color:var(--color-surface)]/10"
          title="Reset (0)"
          @click="reset"
        >
          100%
        </button>
        <span aria-hidden="true" class="mx-1 h-4 w-px bg-[color:var(--color-surface)]/20" />
        <button
          type="button"
          class="rounded px-2 py-1 transition hover:bg-[color:var(--color-surface)]/10"
          title="Close (Esc)"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>

      <img
        ref="imgEl"
        :src="src"
        :alt="alt ?? ''"
        :style="{
          transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
          transition: dragging ? 'none' : 'transform 0.15s ease-out',
          cursor: scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
        }"
        class="max-h-[90vh] max-w-[90vw] select-none object-contain"
        draggable="false"
        @mousedown="onMouseDown"
        @click.stop
      />

      <!-- Help footer -->
      <p
        class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-md bg-slate-800/80 px-3 py-1 text-xs text-white/70"
      >
        Scroll to zoom · Drag to pan · Esc to close
      </p>
    </div>
  </Teleport>
</template>
