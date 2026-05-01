<script setup lang="ts">
/**
 * Live preview pane — Phase 3.5 §7.
 *
 * Iframes the workspace's staging URL and lets the owner / client
 * leave coordinate-anchored pins on top of it. Each pin opens a
 * comment thread (parent_type='pin'), so the existing comment +
 * reaction + @mention machinery applies.
 *
 * Three modes:
 *  - View: overlay is non-interactive. Existing pins are visible
 *    and clickable to open their threads.
 *  - Pin: overlay catches a click, dropping a point pin at the
 *    click location. The freshly-created pin's thread opens
 *    immediately so the user can type their first comment.
 *  - Region: overlay catches a press-drag-release, creating a
 *    rectangle pin around the area. Same comment thread plumbing
 *    as point pins; just rendered as an outlined box.
 *
 * Coordinates are stored as percentages of the overlay rect so pins
 * survive viewport resizes. The overlay's box matches the iframe
 * rect exactly (same parent, position: absolute, inset-0).
 *
 * Cross-origin iframe limitations: we can't introspect the iframe's
 * DOM, so pins are positional only — no "this button on the page"
 * targeting. Good enough for click-to-comment-here annotations.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { isRegionPin, usePinsStore, type PreviewPin } from '@/stores/pins'
import { useCommentsStore } from '@/stores/comments'
import CommentThread from '@/components/comments/CommentThread.vue'

const props = defineProps<{
  workspace: Workspace
  isOwner: boolean
  readOnly: boolean
}>()

const workspaces = useWorkspacesStore()
const pins = usePinsStore()
const comments = useCommentsStore()

// ---------- staging URL ----------
const urlDraft = ref(props.workspace.staging_url ?? '')
const savingUrl = ref(false)
const urlError = ref<string | null>(null)

watch(
  () => props.workspace.staging_url,
  (next) => {
    // Resync if another tab updated it (or our optimistic write
    // landed and the prop refreshed).
    urlDraft.value = next ?? ''
  },
)

async function commitUrl() {
  if (!props.isOwner) return
  const next = urlDraft.value.trim() || null
  if (next === props.workspace.staging_url) return
  savingUrl.value = true
  urlError.value = null
  try {
    await workspaces.updateStagingUrl(props.workspace.id, next)
  } catch (err) {
    urlError.value = err instanceof Error ? err.message : 'Failed to save URL'
  } finally {
    savingUrl.value = false
  }
}

// ---------- pins ----------
onMounted(() => {
  pins.loadByWorkspace(props.workspace.id)
})

// Drop any drag listeners that might still be live if the user
// navigates away mid-drag. Idempotent — removeEventListener with
// a function we never registered is a no-op.
onBeforeUnmount(() => {
  document.removeEventListener('mousemove', onDocMouseMove)
  document.removeEventListener('mouseup', onDocMouseUp)
})

watch(
  () => props.workspace.id,
  (next, prev) => {
    if (next && next !== prev) pins.loadByWorkspace(next)
  },
)

/** Show only pins anchored to the current URL, plus only unresolved
 * unless the "show resolved" toggle is on. Keeps the overlay tidy. */
const showResolved = ref(false)
const visiblePins = computed(() => {
  const url = props.workspace.staging_url ?? ''
  return pins.list.filter((p) => p.url === url).filter((p) => showResolved.value || !p.resolved)
})

// ---------- mode ----------
type Mode = 'view' | 'pin' | 'region'
const mode = ref<Mode>('view')

// ---------- click / drag → new pin ----------
const overlayRef = ref<HTMLElement | null>(null)
const activePinId = ref<string | null>(null)
const creating = ref(false)

/** Point pin path: a single click in 'pin' mode. */
async function onOverlayClick(e: MouseEvent) {
  if (mode.value !== 'pin') return
  if (creating.value) return
  if (!overlayRef.value) return
  if (!props.workspace.staging_url) return

  const rect = overlayRef.value.getBoundingClientRect()
  const x = ((e.clientX - rect.left) / rect.width) * 100
  const y = ((e.clientY - rect.top) / rect.height) * 100
  if (x < 0 || x > 100 || y < 0 || y > 100) return

  creating.value = true
  try {
    const created = await pins.create({
      workspaceId: props.workspace.id,
      url: props.workspace.staging_url,
      xPct: x,
      yPct: y,
    })
    activePinId.value = created.id
    // Drop straight back to view mode after dropping a pin so
    // subsequent clicks open existing pins instead of stacking
    // new ones.
    mode.value = 'view'
  } catch (err) {
    console.error('[preview] create pin failed:', err)
  } finally {
    creating.value = false
  }
}

// ---------- region drag ----------
// Tracked in percentages of the overlay rect so the live preview
// rectangle and the persisted pin agree on coordinates without
// translating later.
const dragging = ref(false)
const dragStart = ref<{ x: number; y: number } | null>(null)
const dragCurrent = ref<{ x: number; y: number } | null>(null)

/** Live preview rectangle while the user is dragging in region mode.
 * Normalized so x/y always points at the top-left regardless of
 * which way the user dragged. */
const dragRect = computed<{ x: number; y: number; width: number; height: number } | null>(() => {
  if (!dragging.value || !dragStart.value || !dragCurrent.value) return null
  const x = Math.min(dragStart.value.x, dragCurrent.value.x)
  const y = Math.min(dragStart.value.y, dragCurrent.value.y)
  const width = Math.abs(dragCurrent.value.x - dragStart.value.x)
  const height = Math.abs(dragCurrent.value.y - dragStart.value.y)
  return { x, y, width, height }
})

function pctFromEvent(e: MouseEvent): { x: number; y: number } | null {
  if (!overlayRef.value) return null
  const rect = overlayRef.value.getBoundingClientRect()
  const x = ((e.clientX - rect.left) / rect.width) * 100
  const y = ((e.clientY - rect.top) / rect.height) * 100
  return { x: clamp(x, 0, 100), y: clamp(y, 0, 100) }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

function onOverlayMouseDown(e: MouseEvent) {
  if (mode.value !== 'region') return
  if (creating.value) return
  if (e.button !== 0) return
  const p = pctFromEvent(e)
  if (!p) return
  e.preventDefault()
  dragging.value = true
  dragStart.value = p
  dragCurrent.value = p
  // Listen on document so the drag follows even if the cursor
  // leaves the overlay rect mid-drag.
  document.addEventListener('mousemove', onDocMouseMove)
  document.addEventListener('mouseup', onDocMouseUp)
}

function onDocMouseMove(e: MouseEvent) {
  if (!dragging.value) return
  const p = pctFromEvent(e)
  if (!p) return
  dragCurrent.value = p
}

async function onDocMouseUp() {
  document.removeEventListener('mousemove', onDocMouseMove)
  document.removeEventListener('mouseup', onDocMouseUp)
  if (!dragging.value || !dragRect.value) {
    dragging.value = false
    dragStart.value = null
    dragCurrent.value = null
    return
  }
  const r = dragRect.value
  dragging.value = false
  dragStart.value = null
  dragCurrent.value = null

  // Reject tiny drags — they're probably an accidental click. The
  // user can use Pin mode for single-point annotations anyway.
  if (r.width < 1 || r.height < 1) {
    mode.value = 'view'
    return
  }
  if (!props.workspace.staging_url) return

  creating.value = true
  try {
    const created = await pins.create({
      workspaceId: props.workspace.id,
      url: props.workspace.staging_url,
      xPct: r.x,
      yPct: r.y,
      widthPct: r.width,
      heightPct: r.height,
    })
    activePinId.value = created.id
    mode.value = 'view'
  } catch (err) {
    console.error('[preview] create region pin failed:', err)
  } finally {
    creating.value = false
  }
}

const activePin = computed(() =>
  activePinId.value ? (pins.list.find((p) => p.id === activePinId.value) ?? null) : null,
)

function openPin(pin: PreviewPin) {
  activePinId.value = pin.id
}

function closePinPanel() {
  activePinId.value = null
}

async function toggleResolved(pin: PreviewPin) {
  try {
    await pins.setResolved(pin.id, !pin.resolved)
  } catch (err) {
    console.error('[preview] toggleResolved failed:', err)
  }
}

async function deletePin(pin: PreviewPin) {
  if (!confirm('Delete this pin and its comments?')) return
  if (activePinId.value === pin.id) closePinPanel()
  try {
    await pins.remove(pin.id)
  } catch (err) {
    console.error('[preview] deletePin failed:', err)
  }
}

/** Pin number displayed in the marker. We number visible pins in
 * creation order so they read top-to-bottom of the URL session. */
function pinIndex(pin: PreviewPin): number {
  return visiblePins.value.findIndex((p) => p.id === pin.id) + 1
}

/** Comment count for a pin, shown as a small badge on the marker. */
function pinCommentCount(pin: PreviewPin): number {
  return comments.listFor('pin', pin.id).value.length
}
</script>

<template>
  <div class="flex h-full min-w-0 flex-1 flex-col">
    <!-- Toolbar -->
    <header
      class="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-5 py-2.5"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <span class="text-xs font-semibold uppercase tracking-wider text-muted">URL</span>
        <input
          v-if="isOwner"
          v-model="urlDraft"
          type="url"
          placeholder="https://staging.example.com"
          class="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-default disabled:opacity-60"
          :disabled="savingUrl"
          @blur="commitUrl"
          @keydown.enter.prevent="commitUrl"
        />
        <span
          v-else
          class="min-w-0 flex-1 truncate rounded-md bg-slate-50 px-2 py-1 text-sm text-muted"
          :title="workspace.staging_url ?? ''"
        >
          {{ workspace.staging_url || 'No staging URL set' }}
        </span>
        <span
          v-if="urlError"
          class="rounded bg-red-50 px-2 py-0.5 text-xs text-red-700"
          role="alert"
        >
          {{ urlError }}
        </span>
      </div>

      <!-- Mode toggle: View | Pin | Region. Pin = single click drops a
           point; Region = press-drag-release outlines a rectangle. -->
      <div
        v-if="!readOnly && workspace.staging_url"
        class="flex items-center gap-0.5 rounded-md border border-slate-300 bg-white p-0.5"
      >
        <button
          type="button"
          class="rounded px-2 py-1 text-xs font-medium transition"
          :class="mode === 'view' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          @click="mode = 'view'"
        >
          View
        </button>
        <button
          type="button"
          class="rounded px-2 py-1 text-xs font-medium transition"
          :class="mode === 'pin' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          title="Click to drop a single-point pin"
          @click="mode = 'pin'"
        >
          Pin
        </button>
        <button
          type="button"
          class="rounded px-2 py-1 text-xs font-medium transition"
          :class="mode === 'region' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          title="Click and drag to highlight an area"
          @click="mode = 'region'"
        >
          Region
        </button>
      </div>

      <!-- Resolved toggle -->
      <label
        v-if="workspace.staging_url"
        class="flex cursor-pointer items-center gap-1 text-xs text-muted"
      >
        <input v-model="showResolved" type="checkbox" class="size-3" />
        Show resolved
      </label>
    </header>

    <!-- Empty state -->
    <div
      v-if="!workspace.staging_url"
      class="flex flex-1 items-center justify-center bg-slate-50 px-6 text-center"
    >
      <div class="max-w-sm">
        <p class="text-base font-medium text-ink">No staging URL yet</p>
        <p class="mt-1 text-sm text-muted">
          {{
            isOwner
              ? 'Paste your staging URL above to start previewing the build and pinning comments on it.'
              : 'Once the freelancer adds a staging URL it will load here for you to leave feedback on.'
          }}
        </p>
      </div>
    </div>

    <!-- Live area: iframe + overlay + side panel -->
    <div v-else class="relative flex min-h-0 flex-1">
      <!-- Iframe + pin overlay column -->
      <div class="relative flex min-h-0 flex-1 bg-slate-100">
        <iframe
          :src="workspace.staging_url"
          class="size-full border-0 bg-white"
          referrerpolicy="no-referrer"
          sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        />

        <!-- Overlay: catches clicks/drags in pin or region mode; in
             view mode it passes pointer events through to the iframe
             (so the user can scroll / interact with the page itself).
             Pin markers always have pointer-events: auto so they're
             clickable regardless of mode. -->
        <div
          ref="overlayRef"
          class="absolute inset-0"
          :class="[
            mode === 'view'
              ? 'pointer-events-none'
              : 'pointer-events-auto cursor-crosshair bg-brand/5',
          ]"
          @click="onOverlayClick"
          @mousedown="onOverlayMouseDown"
        >
          <!-- Existing pins -->
          <template v-for="pin in visiblePins" :key="pin.id">
            <!-- Region (rectangle) variant -->
            <button
              v-if="isRegionPin(pin)"
              type="button"
              class="pointer-events-auto absolute rounded-md border-2 transition hover:bg-brand/10"
              :style="{
                left: `${pin.x_pct}%`,
                top: `${pin.y_pct}%`,
                width: `${pin.width_pct}%`,
                height: `${pin.height_pct}%`,
              }"
              :class="[
                pin.resolved ? 'border-emerald-500 bg-emerald-500/5' : 'border-brand bg-brand/5',
                activePinId === pin.id ? 'ring-4 ring-brand/30' : '',
              ]"
              :title="pin.resolved ? 'Resolved region' : 'Open region'"
              @click.stop="openPin(pin)"
            >
              <span
                class="absolute -left-3 -top-3 flex size-7 items-center justify-center rounded-full text-xs font-bold text-white shadow-md"
                :class="pin.resolved ? 'bg-emerald-500' : 'bg-brand'"
              >
                {{ pinIndex(pin) }}
              </span>
              <span
                v-if="pinCommentCount(pin) > 0"
                class="absolute -right-2 -top-2 flex size-4 items-center justify-center rounded-full bg-white text-[9px] font-bold text-ink ring-2 ring-white"
                aria-hidden="true"
              >
                {{ pinCommentCount(pin) }}
              </span>
            </button>

            <!-- Point (circle) variant -->
            <button
              v-else
              type="button"
              class="pointer-events-auto absolute -translate-x-1/2 -translate-y-full transform rounded-full text-white shadow-md transition hover:scale-110"
              :style="{
                left: `${pin.x_pct}%`,
                top: `${pin.y_pct}%`,
              }"
              :class="[
                pin.resolved ? 'bg-emerald-500' : 'bg-brand',
                activePinId === pin.id ? 'ring-4 ring-brand/30' : '',
              ]"
              :title="pin.resolved ? 'Resolved pin' : 'Open pin'"
              @click.stop="openPin(pin)"
            >
              <span class="flex size-7 items-center justify-center text-xs font-bold leading-none">
                {{ pinIndex(pin) }}
              </span>
              <span
                v-if="pinCommentCount(pin) > 0"
                class="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-white text-[9px] font-bold text-ink ring-2 ring-white"
                aria-hidden="true"
              >
                {{ pinCommentCount(pin) }}
              </span>
            </button>
          </template>

          <!-- Live drag preview rectangle (region mode only) -->
          <div
            v-if="dragRect"
            class="pointer-events-none absolute rounded-md border-2 border-dashed border-brand bg-brand/10"
            :style="{
              left: `${dragRect.x}%`,
              top: `${dragRect.y}%`,
              width: `${dragRect.width}%`,
              height: `${dragRect.height}%`,
            }"
          />

          <!-- Mode hints -->
          <div
            v-if="mode === 'pin' && !creating"
            class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-slate-900/85 px-3 py-1 text-xs text-white shadow"
          >
            Click to drop a pin
          </div>
          <div
            v-else-if="mode === 'region' && !creating && !dragging"
            class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-slate-900/85 px-3 py-1 text-xs text-white shadow"
          >
            Click and drag to outline a region
          </div>
        </div>
      </div>

      <!-- Pin thread side panel -->
      <aside
        v-if="activePin"
        class="flex w-96 shrink-0 flex-col overflow-y-auto border-l border-slate-200 bg-white"
      >
        <header class="flex items-center justify-between border-b border-slate-200 px-4 py-2">
          <div class="flex items-center gap-2">
            <span
              class="flex size-6 items-center justify-center rounded-full text-xs font-bold text-white"
              :class="activePin.resolved ? 'bg-emerald-500' : 'bg-brand'"
            >
              {{ pinIndex(activePin) }}
            </span>
            <span class="text-sm font-medium text-ink">
              {{ activePin.resolved ? 'Resolved pin' : 'Pin' }}
            </span>
          </div>
          <button
            type="button"
            class="rounded-md p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
            aria-label="Close"
            @click="closePinPanel"
          >
            ×
          </button>
        </header>

        <div class="flex flex-col gap-2 px-4 py-3">
          <button
            v-if="!readOnly"
            type="button"
            class="rounded-md border border-slate-300 px-3 py-1 text-xs font-medium text-ink transition hover:border-brand hover:text-brand"
            @click="toggleResolved(activePin)"
          >
            {{ activePin.resolved ? 'Reopen' : 'Mark resolved' }}
          </button>
          <button
            v-if="isOwner"
            type="button"
            class="rounded-md border border-red-200 px-3 py-1 text-xs font-medium text-red-700 transition hover:bg-red-50"
            @click="deletePin(activePin)"
          >
            Delete pin
          </button>
        </div>

        <div class="flex-1 px-4 pb-4">
          <CommentThread parent-type="pin" :parent-id="activePin.id" :workspace-id="workspace.id" />
        </div>
      </aside>
    </div>
  </div>
</template>
