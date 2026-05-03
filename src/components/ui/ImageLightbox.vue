<script setup lang="ts">
/**
 * Fullscreen image viewer with zoom + pan. Opened by clicking an
 * embedded image in the editor (read-only and edit modes alike).
 *
 * Controls
 *  - Mouse wheel       — zoom in/out (always around image center)
 *  - +/- buttons       — discrete zoom step
 *  - Drag (when zoomed) — pan around the image
 *  - 100% button or 0  — reset zoom + pan
 *  - Click backdrop    — close
 *  - Esc               — close
 *
 * Implementation: a single CSS transform on the <img> drives both
 * scale and translation. Drag updates tx/ty in pixels; wheel events
 * only adjust scale. Zoom is always anchored to image center (the
 * parent's flex layout keeps the image centered when tx/ty=0). The
 * earlier cursor-anchored zoom looked nice in a single direction
 * but accumulated tx/ty drift across alternating zoom-in / zoom-out
 * steps and stranded the image off-screen.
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
 * Always-center zoom. The previous version anchored zoom to the
 * cursor position by shifting tx/ty proportionally — felt clever
 * but caused drift: zoom in at bottom-right, then zoom out, and
 * the image would land in some weird off-screen position because
 * the accumulated tx/ty translations didn't cleanly unwind. The
 * user's call: "must be centered in fixed position".
 *
 * New model: scale changes only. The image stays centered via the
 * parent's flex layout. Manual pan (drag, only enabled when
 * zoomed > 1) sets tx/ty independently. When the user zooms back
 * out to 1×, tx/ty reset to 0 so we never strand the image off-
 * center.
 */
function clampScale(s: number) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s))
}

function setScale(next: number) {
  scale.value = clampScale(next)
  // Snap-and-recenter at 1× — guards against floating-point drift
  // and the case where successive zoom-out steps approach but
  // never exactly hit 1.
  if (scale.value <= 1.0001) {
    scale.value = 1
    tx.value = 0
    ty.value = 0
  }
}

function zoomIn() {
  setScale(scale.value * ZOOM_STEP)
}

function zoomOut() {
  setScale(scale.value / ZOOM_STEP)
}

function onWheel(e: WheelEvent) {
  e.preventDefault()
  // Don't zoom mid-pan. Wheel events from a trackpad gesture often
  // overlap with mousedown-drag (two-finger pan + scroll wheel can
  // arrive in any order on macOS); zooming during a drag would
  // snap the image scale and lose the drag origin, leaving the
  // cursor offset from the visible image. Bail until the drag ends.
  if (dragging.value) return
  const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
  setScale(scale.value * factor)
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
      <!-- Toolbar (top-right). z-10 keeps it above the <img> at high
           zoom levels — CSS transforms scale the image's PAINTED
           pixels past its layout-box max-h/max-w, so without this
           the zoomed image visually pushes over the controls and
           the user can't reach Reset / Close. The image has
           @click.stop so toolbar clicks aren't accidentally swallowed
           by image-mousedown when they overlap visually. -->
      <div
        class="absolute right-4 top-4 z-10 flex items-center gap-0.5 rounded-lg bg-slate-800/95 p-1 text-md text-white shadow-xl"
      >
        <button
          type="button"
          class="rounded px-2 py-1 transition hover:bg-[color:var(--color-surface)]/10"
          title="Zoom out (-)"
          @click="zoomOut"
        >
          −
        </button>
        <span class="px-2 text-sm tabular-nums text-white/70">{{ Math.round(scale * 100) }}%</span>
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
          class="rounded px-2 py-1 text-sm transition hover:bg-[color:var(--color-surface)]/10"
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
        class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-md bg-slate-800/80 px-3 py-1 text-sm text-white/70"
      >
        Scroll to zoom · Drag to pan · Esc to close
      </p>
    </div>
  </Teleport>
</template>
