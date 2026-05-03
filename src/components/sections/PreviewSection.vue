<script setup lang="ts">
/**
 * Live preview pane — Phase 4 / preview-as-snapshot pivot.
 *
 * Snapshots replace the live iframe as the canonical pinning
 * surface. Each snapshot is a captured screenshot of a URL at a
 * point in time, stored in workspace-files Storage. Pins anchor
 * to a specific snapshot's pixel grid via preview_pins.snapshot_id
 * (rock-solid coordinates), not to a moving live page.
 *
 * Capture pipeline:
 *   1. Owner clicks "+ Capture" → modal asks for URL + title.
 *   2. Frontend calls supabase.functions.invoke('capture', ...).
 *   3. Edge Function inserts a pending row, runs the browser,
 *      uploads PNG, flips status to 'ready'.
 *   4. Realtime broadcasts the UPDATE; the snapshot card flips
 *      from "Capturing…" to the rendered image.
 *
 * Pin modes (View / Pin / Region) are unchanged — they now
 * operate on the snapshot <img> instead of an <iframe>. Click +
 * drag positioning still uses % of the canvas rect.
 *
 * Live preview itself is now a small "Open live →" link (target
 * _blank) for anyone who wants to interact with the actual site.
 * No iframe, no cross-origin issues, no navigation tracking.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { isRegionPin, usePinsStore, type PreviewPin } from '@/stores/pins'
import { useSnapshotsStore, type Snapshot } from '@/stores/snapshots'
import { useCommentsStore } from '@/stores/comments'
import { formatRelTime } from '@/lib/time'
import CommentThread from '@/components/comments/CommentThread.vue'
import TouchHint from '@/components/ui/TouchHint.vue'

const props = defineProps<{
  workspace: Workspace
  isOwner: boolean
  readOnly: boolean
}>()

const workspaces = useWorkspacesStore()
const snapshots = useSnapshotsStore()
const pins = usePinsStore()
const comments = useCommentsStore()

// ---------- staging URL (default for capture form) ----------
const urlDraft = ref(props.workspace.staging_url ?? '')
const savingUrl = ref(false)
const urlError = ref<string | null>(null)

watch(
  () => props.workspace.staging_url,
  (next) => {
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

// ---------- snapshots ----------
function loadAll(wsId: string) {
  snapshots.loadByWorkspace(wsId).catch((e) => {
    console.error('[PreviewSection] snapshots.loadByWorkspace failed', e)
  })
  pins.loadByWorkspace(wsId).catch((e) => {
    console.error('[PreviewSection] pins.loadByWorkspace failed', e)
  })
}
onMounted(() => loadAll(props.workspace.id))

watch(
  () => props.workspace.id,
  (next, prev) => {
    if (next && next !== prev) loadAll(next)
  },
)

/** The snapshot currently displayed. Defaults to the most recent
 * ready one; user can pick a different one from the list. */
const activeSnapshotId = ref<string | null>(null)

const activeSnapshot = computed<Snapshot | null>(() => {
  if (activeSnapshotId.value) {
    return snapshots.list.find((s) => s.id === activeSnapshotId.value) ?? null
  }
  // Auto-pick the most recent ready snapshot.
  return snapshots.list.find((s) => s.status === 'ready') ?? null
})

watch(activeSnapshot, (next) => {
  // Keep activeSnapshotId in sync with auto-pick so list selection
  // highlights the right card.
  if (next && activeSnapshotId.value !== next.id) {
    activeSnapshotId.value = next.id
  }
})

// ---------- signed image URL ----------
// Snapshots live in a private bucket; we sign URLs on demand.
// Re-sign whenever the active snapshot's storage_path changes
// (different snapshot, status flipping to ready, etc.).
const activeImageUrl = ref<string | null>(null)
const resolvingImage = ref(false)

watch(
  activeSnapshot,
  async (next) => {
    activeImageUrl.value = null
    if (!next || next.status !== 'ready') return
    resolvingImage.value = true
    activeImageUrl.value = await snapshots.signedUrl(next.storage_path)
    resolvingImage.value = false
  },
  { immediate: true },
)

// ---------- pins ----------
/** Pins anchored to the active snapshot, filtered by resolved
 * toggle. Only snapshot-anchored pins (snapshot_id matches);
 * legacy URL-only pins are not surfaced — they belonged to the
 * removed live-iframe flow. */
const showResolved = ref(false)
const visiblePins = computed(() => {
  const snap = activeSnapshot.value
  if (!snap) return []
  return pins.list
    .filter((p) => p.snapshot_id === snap.id)
    .filter((p) => showResolved.value || !p.resolved)
})

// Bulk-load comments for every visible pin so the per-pin count
// badge is populated without the user having to open each thread.
// loadForMany dedupes against the cache, so re-running on every
// visiblePins change costs at most one round-trip per new pin
// that appears (drag-creates, realtime inserts, snapshot switches).
watch(
  visiblePins,
  (next) => {
    const ids = next.map((p) => p.id)
    if (ids.length > 0) void comments.loadForMany('pin', ids)
  },
  { immediate: true },
)

// ---------- workspace-wide pins list ----------
/** Every pin in the workspace, decorated with its snapshot info and
 * the per-snapshot creation index. Used by the Pins panel in the left
 * sidebar so the user can jump to any pin regardless of which
 * snapshot is currently active. Respects `showResolved` to match the
 * canvas filter. Sorted by snapshot creation order, then by pin
 * creation order within a snapshot — same order pins were laid
 * down, so the index displayed matches the on-canvas number. */
interface WorkspacePinRow {
  pin: PreviewPin
  snapshot: Snapshot
  indexInSnapshot: number
}
const workspacePinsList = computed<WorkspacePinRow[]>(() => {
  const snapshotById = new Map(snapshots.list.map((s) => [s.id, s]))
  // Group pins by snapshot, ordered by created_at within each group.
  const bySnapshot = new Map<string, PreviewPin[]>()
  for (const pin of pins.list) {
    if (!pin.snapshot_id) continue // legacy URL-only pins are not surfaced
    if (!showResolved.value && pin.resolved) continue
    if (!snapshotById.has(pin.snapshot_id)) continue
    const arr = bySnapshot.get(pin.snapshot_id) ?? []
    arr.push(pin)
    bySnapshot.set(pin.snapshot_id, arr)
  }
  for (const arr of bySnapshot.values()) {
    arr.sort((a, b) => a.created_at.localeCompare(b.created_at))
  }
  // Outer order = snapshot order in the sidebar (most recent first,
  // mirroring the snapshots list ordering from the store).
  const out: WorkspacePinRow[] = []
  for (const snap of snapshots.list) {
    const arr = bySnapshot.get(snap.id)
    if (!arr) continue
    arr.forEach((pin, idx) => {
      out.push({ pin, snapshot: snap, indexInSnapshot: idx + 1 })
    })
  }
  return out
})

// Bulk-load comments for every workspace pin too (not just the
// active snapshot) so the count badges in the Pins panel are
// populated without the user having to switch snapshots first.
watch(
  workspacePinsList,
  (next) => {
    const ids = next.map((row) => row.pin.id)
    if (ids.length > 0) void comments.loadForMany('pin', ids)
  },
  { immediate: true },
)

// ---------- mode + canvas click/drag ----------
type Mode = 'view' | 'pin' | 'region'
const mode = ref<Mode>('view')

const canvasRef = ref<HTMLElement | null>(null)
const activePinId = ref<string | null>(null)
const creating = ref(false)

// ---------- name-pin modal ----------
// Hold the pending pin geometry while the user names it. Submitting
// the modal creates the pin with that label; cancelling drops it.
type PendingPin =
  | { kind: 'point'; xPct: number; yPct: number }
  | { kind: 'region'; xPct: number; yPct: number; widthPct: number; heightPct: number }

const pendingPin = ref<PendingPin | null>(null)
const pendingLabel = ref('')
const namePinError = ref<string | null>(null)
const namePinInputRef = ref<HTMLInputElement | null>(null)

function openNamePinModal(p: PendingPin) {
  pendingPin.value = p
  pendingLabel.value = ''
  namePinError.value = null
  // Focus once the modal renders.
  void nextTick(() => namePinInputRef.value?.focus())
}

function cancelNamePin() {
  pendingPin.value = null
  pendingLabel.value = ''
  namePinError.value = null
  mode.value = 'view'
}

async function submitNamePin() {
  if (!pendingPin.value) return
  const snap = activeSnapshot.value
  if (!snap) {
    cancelNamePin()
    return
  }
  const label = pendingLabel.value.trim()
  if (!label) {
    namePinError.value = 'Give it a short name so the pins panel reads.'
    return
  }
  if (label.length > 80) {
    namePinError.value = 'Keep it under 80 characters.'
    return
  }
  creating.value = true
  namePinError.value = null
  try {
    const args = {
      workspaceId: props.workspace.id,
      url: snap.url,
      snapshotId: snap.id,
      label,
      xPct: pendingPin.value.xPct,
      yPct: pendingPin.value.yPct,
      ...(pendingPin.value.kind === 'region'
        ? {
            widthPct: pendingPin.value.widthPct,
            heightPct: pendingPin.value.heightPct,
          }
        : {}),
    }
    const created = await pins.create(args)
    activePinId.value = created.id
    pendingPin.value = null
    pendingLabel.value = ''
    mode.value = 'view'
  } catch (err) {
    namePinError.value = err instanceof Error ? err.message : 'Failed to create pin'
  } finally {
    creating.value = false
  }
}

function pctFromEvent(e: MouseEvent): { x: number; y: number } | null {
  if (!canvasRef.value) return null
  const rect = canvasRef.value.getBoundingClientRect()
  const x = ((e.clientX - rect.left) / rect.width) * 100
  const y = ((e.clientY - rect.top) / rect.height) * 100
  return { x: clamp(x, 0, 100), y: clamp(y, 0, 100) }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

function onCanvasClick(e: MouseEvent) {
  if (mode.value !== 'pin') return
  if (creating.value) return
  if (pendingPin.value) return
  const snap = activeSnapshot.value
  if (!snap) return
  // Defensive: refuse to drop a pin when the snapshot is still
  // missing its image dimensions (capture in flight, or a legacy
  // row that never wrote them). The pctFromEvent math depends on
  // the rendered image's bounding rect; if image_width is null the
  // image hasn't loaded with intrinsic dims yet and the rect can
  // be 0 in some browsers, producing NaN percentages that pin to
  // the upper-left corner.
  if (!snap.image_width || !snap.image_height) return
  const p = pctFromEvent(e)
  if (!p) return

  // Hold the geometry; the modal will create the pin on submit so
  // the user can name it before it lands in the pins list.
  openNamePinModal({ kind: 'point', xPct: p.x, yPct: p.y })
}

// ---------- region drag ----------
const dragging = ref(false)
const dragStart = ref<{ x: number; y: number } | null>(null)
const dragCurrent = ref<{ x: number; y: number } | null>(null)

const dragRect = computed<{ x: number; y: number; width: number; height: number } | null>(() => {
  if (!dragging.value || !dragStart.value || !dragCurrent.value) return null
  const x = Math.min(dragStart.value.x, dragCurrent.value.x)
  const y = Math.min(dragStart.value.y, dragCurrent.value.y)
  const width = Math.abs(dragCurrent.value.x - dragStart.value.x)
  const height = Math.abs(dragCurrent.value.y - dragStart.value.y)
  return { x, y, width, height }
})

function onCanvasMouseDown(e: MouseEvent) {
  if (mode.value !== 'region') return
  if (creating.value) return
  if (e.button !== 0) return
  // Same defensive guard as onCanvasClick — when image_width/height
  // is null the bounding-rect math in pctFromEvent can produce NaN
  // percentages and a region pin pinned to (0,0) with 0 size.
  const snap = activeSnapshot.value
  if (!snap || !snap.image_width || !snap.image_height) return
  const p = pctFromEvent(e)
  if (!p) return
  e.preventDefault()
  dragging.value = true
  dragStart.value = p
  dragCurrent.value = p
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

  if (r.width < 1 || r.height < 1) {
    mode.value = 'view'
    return
  }
  const snap = activeSnapshot.value
  if (!snap) return

  // Same as point pins: hold geometry, prompt for a name, then create.
  openNamePinModal({
    kind: 'region',
    xPct: r.x,
    yPct: r.y,
    widthPct: r.width,
    heightPct: r.height,
  })
}

onBeforeUnmount(() => {
  document.removeEventListener('mousemove', onDocMouseMove)
  document.removeEventListener('mouseup', onDocMouseUp)
})

// ---------- pin thread side panel ----------
const activePin = computed(() =>
  activePinId.value ? (pins.list.find((p) => p.id === activePinId.value) ?? null) : null,
)

function openPin(pin: PreviewPin) {
  activePinId.value = pin.id
  // Switch to the pin's snapshot if needed.
  if (pin.snapshot_id && pin.snapshot_id !== activeSnapshot.value?.id) {
    activeSnapshotId.value = pin.snapshot_id
  }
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

function pinIndex(pin: PreviewPin): number {
  return visiblePins.value.findIndex((p) => p.id === pin.id) + 1
}

function pinCommentCount(pin: PreviewPin): number {
  return comments.listFor('pin', pin.id).value.length
}

/**
 * Truncate the pin label to ~28 chars so the workspace pins panel
 * row stays one-line. Older pins without a label fall back to a
 * "(unnamed)" placeholder so the row reads consistently.
 */
function pinLabelDisplay(pin: PreviewPin): string {
  if (!pin.label) return '(unnamed)'
  const max = 28
  if (pin.label.length <= max) return pin.label
  return pin.label.slice(0, max - 1).trimEnd() + '…'
}

// ---------- capture modal ----------
const captureOpen = ref(false)
const captureUrl = ref('')
const captureTitle = ref('')
const capturing = ref(false)
const captureError = ref<string | null>(null)

function openCapture() {
  captureUrl.value = props.workspace.staging_url ?? ''
  captureTitle.value = ''
  captureError.value = null
  captureOpen.value = true
}

function closeCapture() {
  captureOpen.value = false
}

async function submitCapture() {
  const url = captureUrl.value.trim()
  if (!url) return
  capturing.value = true
  captureError.value = null
  try {
    const created = await snapshots.capture({
      workspaceId: props.workspace.id,
      url,
      title: captureTitle.value.trim() || null,
    })
    activeSnapshotId.value = created.id
    closeCapture()
  } catch (err) {
    captureError.value = err instanceof Error ? err.message : 'Capture failed'
  } finally {
    capturing.value = false
  }
}

async function deleteSnapshot(snap: Snapshot) {
  if (!confirm(`Delete snapshot "${snap.title || snap.url}" and all its pins?`)) return
  try {
    await snapshots.remove(snap.id)
    if (activeSnapshotId.value === snap.id) activeSnapshotId.value = null
  } catch (err) {
    console.error('[preview] deleteSnapshot failed:', err)
  }
}
</script>

<template>
  <div class="flex h-full min-w-0 flex-1 flex-col">
    <!-- Toolbar -->
    <header
      class="flex shrink-0 flex-wrap items-center gap-3 border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-4 py-2"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <span class="text-sm font-semibold uppercase tracking-wider text-muted">URL</span>
        <input
          v-if="isOwner"
          v-model="urlDraft"
          type="url"
          placeholder="https://staging.example.com"
          class="min-w-0 flex-1 rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-1 text-md outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-default disabled:opacity-60"
          :disabled="savingUrl"
          @blur="commitUrl"
          @keydown.enter.prevent="commitUrl"
        />
        <span
          v-else
          class="min-w-0 flex-1 truncate rounded-md bg-[color:var(--color-surface-2)] px-2 py-1 text-md text-muted"
          :title="workspace.staging_url ?? ''"
        >
          {{ workspace.staging_url || 'No staging URL set' }}
        </span>
        <a
          v-if="workspace.staging_url"
          :href="workspace.staging_url"
          target="_blank"
          rel="noopener"
          class="text-sm text-muted underline-offset-2 hover:text-brand hover:underline"
          title="Open the live page in a new tab"
        >
          Open live →
        </a>
        <span
          v-if="urlError"
          class="rounded bg-red-50 px-2 py-0.5 text-sm text-red-700"
          role="alert"
        >
          {{ urlError }}
        </span>
      </div>

      <button
        v-if="isOwner"
        type="button"
        class="btn-primary px-3 py-1 text-sm"
        @click="openCapture"
      >
        + Capture
      </button>

      <div
        v-if="!readOnly && activeSnapshot"
        class="flex items-center gap-0.5 rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] p-0.5"
      >
        <button
          type="button"
          class="rounded px-2 py-1 text-sm font-medium transition"
          :class="mode === 'view' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          @click="mode = 'view'"
        >
          View
        </button>
        <button
          type="button"
          class="rounded px-2 py-1 text-sm font-medium transition"
          :class="mode === 'pin' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          @click="mode = 'pin'"
        >
          Pin
        </button>
        <button
          type="button"
          class="rounded px-2 py-1 text-sm font-medium transition"
          :class="mode === 'region' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          @click="mode = 'region'"
        >
          Region
        </button>
      </div>

      <label
        v-if="activeSnapshot"
        class="flex cursor-pointer items-center gap-1 text-sm text-muted"
      >
        <input v-model="showResolved" type="checkbox" class="size-3" />
        Show resolved
      </label>
    </header>

    <!-- Touch-only callout when the user picks Region mode. The
         drag handlers are mouse-event-based so region drawing
         doesn't work on touch — point pins (single tap) still
         work fine. -->
    <div v-if="mode === 'region'" class="px-4 pt-2 lg:hidden">
      <TouchHint
        message="Region drawing works best on desktop. On touch, use Pin mode (single tap)."
      />
    </div>

    <!-- Empty state: no snapshots yet -->
    <div
      v-if="snapshots.list.length === 0 && !snapshots.loading"
      class="flex flex-1 items-center justify-center bg-[color:var(--color-surface-2)] px-6 text-center"
    >
      <div class="max-w-md">
        <p class="text-base font-medium text-ink">No snapshots yet</p>
        <p class="mt-1 text-md text-muted">
          {{
            isOwner
              ? 'Capture a screenshot of any URL to start pinning comments. Pins anchor to the captured image — they stay put even when the live site changes.'
              : 'Once the freelancer captures a page it will show up here for you to leave feedback on.'
          }}
        </p>
        <button
          v-if="isOwner"
          type="button"
          class="btn-primary mt-4 px-4 py-2 text-md"
          @click="openCapture"
        >
          + Capture page
        </button>
      </div>
    </div>

    <!-- Live area: snapshots list + canvas + side panel.
         `relative` here is what anchors the pin-thread <aside>
         (positioned absolute later) — moving it out of the
         scrolling canvas column means the panel spans the full
         visible body height regardless of how far the user has
         scrolled inside the canvas. -->
    <div v-else class="relative flex min-h-0 flex-1">
      <!-- Snapshots list -->
      <aside
        class="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] p-2"
      >
        <p class="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
          Snapshots
        </p>
        <button
          v-for="snap in snapshots.list"
          :key="snap.id"
          type="button"
          class="group flex flex-col rounded-md border bg-[color:var(--color-surface)] p-2 text-left transition hover:border-brand"
          :class="
            activeSnapshot?.id === snap.id
              ? 'border-brand ring-2 ring-brand/20'
              : 'border-[color:var(--color-rule)]'
          "
          @click="activeSnapshotId = snap.id"
        >
          <div class="flex items-start justify-between gap-1">
            <p
              class="min-w-0 flex-1 truncate text-sm font-medium text-ink"
              :title="snap.title || snap.url"
            >
              {{ snap.title || snap.url }}
            </p>
            <button
              v-if="isOwner"
              type="button"
              class="rounded p-0.5 text-muted opacity-0 transition hover:bg-[color:var(--color-surface-2)] hover:text-red-600 group-hover:opacity-100"
              :title="'Delete snapshot'"
              aria-label="Delete snapshot"
              @click.stop="deleteSnapshot(snap)"
            >
              ×
            </button>
          </div>
          <p class="mt-0.5 truncate text-[10px] text-muted" :title="snap.url">{{ snap.url }}</p>
          <p class="mt-1 flex items-center gap-1 text-[10px] text-muted">
            <span
              v-if="snap.status === 'pending'"
              class="rounded-full bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800"
            >
              Capturing…
            </span>
            <span
              v-else-if="snap.status === 'failed'"
              class="rounded-full bg-red-100 px-1.5 py-0.5 font-medium text-red-700"
              :title="snap.error ?? ''"
            >
              Failed
            </span>
            <span v-else>{{ formatRelTime(snap.created_at) }}</span>
          </p>
        </button>

        <!-- Pins panel — every pin/region in the workspace, click to
             jump to its snapshot + open the thread. Mirrors the
             showResolved toggle so the list matches what's on the
             canvas. -->
        <p
          v-if="workspacePinsList.length > 0"
          class="mt-3 flex items-center justify-between px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted"
        >
          <span>Pins</span>
          <span class="font-medium normal-case tracking-normal">{{
            workspacePinsList.length
          }}</span>
        </p>
        <button
          v-for="row in workspacePinsList"
          :key="row.pin.id"
          type="button"
          class="group flex flex-col rounded-md border bg-[color:var(--color-surface)] p-2 text-left transition hover:border-brand"
          :class="
            activePinId === row.pin.id
              ? 'border-brand ring-2 ring-brand/20'
              : 'border-[color:var(--color-rule)]'
          "
          @click="openPin(row.pin)"
        >
          <div class="flex items-center gap-1.5">
            <!-- Type indicator: filled dot for point pins, square outline
                 for region pins; mirrors the on-canvas affordance. -->
            <span
              v-if="isRegionPin(row.pin)"
              aria-hidden="true"
              class="inline-block size-2.5 shrink-0 rounded-sm border-2"
              :class="row.pin.resolved ? 'border-emerald-500' : 'border-brand'"
            />
            <span
              v-else
              aria-hidden="true"
              class="inline-block size-2.5 shrink-0 rounded-full"
              :class="row.pin.resolved ? 'bg-emerald-500' : 'bg-brand'"
            />
            <span class="text-[11px] font-medium text-ink">#{{ row.indexInSnapshot }}</span>
            <span
              v-if="row.pin.resolved"
              class="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-medium text-emerald-700"
            >
              resolved
            </span>
            <span
              v-if="pinCommentCount(row.pin) > 0"
              class="ml-auto rounded-full bg-[color:var(--color-surface-2)] px-1.5 py-0.5 text-[9px] font-medium text-muted"
              :title="`${pinCommentCount(row.pin)} comment${pinCommentCount(row.pin) === 1 ? '' : 's'}`"
            >
              {{ pinCommentCount(row.pin) }}
            </span>
          </div>
          <p
            class="mt-0.5 truncate text-sm font-medium text-ink"
            :class="{ 'italic text-muted': !row.pin.label }"
            :title="row.pin.label ?? '(unnamed pin)'"
          >
            {{ pinLabelDisplay(row.pin) }}
          </p>
          <p
            class="mt-0.5 truncate text-[10px] text-muted"
            :title="row.snapshot.title || row.snapshot.url"
          >
            {{ row.snapshot.title || row.snapshot.url }}
          </p>
        </button>
      </aside>

      <!-- Canvas column -->
      <div class="relative flex min-h-0 flex-1 overflow-auto bg-[color:var(--color-surface-2)]">
        <!-- No active snapshot (e.g. all pending or just deleted) -->
        <div
          v-if="!activeSnapshot"
          class="flex min-h-full flex-1 items-center justify-center px-6 text-md italic text-muted"
        >
          Pick a snapshot from the list.
        </div>

        <!-- Pending state -->
        <div
          v-else-if="activeSnapshot.status === 'pending'"
          class="flex min-h-full flex-1 items-center justify-center px-6 text-md text-muted"
        >
          <div class="text-center">
            <p class="text-base font-medium text-ink">Capturing…</p>
            <p class="mt-1 text-sm">Browser is rendering the page. Usually 5–15 seconds.</p>
          </div>
        </div>

        <!-- Failed -->
        <div
          v-else-if="activeSnapshot.status === 'failed'"
          class="flex min-h-full flex-1 items-center justify-center px-6"
        >
          <div class="max-w-md rounded-md border border-red-200 bg-red-50 p-4 text-md text-red-700">
            <p class="font-medium">Capture failed</p>
            <p class="mt-1 text-sm">{{ activeSnapshot.error || 'Unknown error.' }}</p>
            <button
              v-if="isOwner"
              type="button"
              class="mt-2 rounded-md border border-red-300 px-2 py-1 text-sm font-medium text-red-700 transition hover:bg-red-100"
              @click="deleteSnapshot(activeSnapshot)"
            >
              Remove this snapshot
            </button>
          </div>
        </div>

        <!-- Ready: image + pin overlay -->
        <div
          v-else-if="activeImageUrl"
          ref="canvasRef"
          class="relative mx-auto"
          :class="[mode === 'view' ? '' : 'cursor-crosshair']"
          :style="{
            width: activeSnapshot.image_width ? `${activeSnapshot.image_width}px` : '100%',
          }"
          @click="onCanvasClick"
          @mousedown="onCanvasMouseDown"
        >
          <img
            :src="activeImageUrl"
            :alt="activeSnapshot.title ?? activeSnapshot.url"
            class="block h-auto w-full select-none"
            draggable="false"
          />

          <!-- Existing pins -->
          <template v-for="pin in visiblePins" :key="pin.id">
            <button
              v-if="isRegionPin(pin)"
              type="button"
              class="absolute rounded-md border-2 transition hover:bg-brand/10"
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
                class="absolute -left-3 -top-3 flex size-7 items-center justify-center rounded-full text-sm font-bold text-white shadow-md"
                :class="pin.resolved ? 'bg-emerald-500' : 'bg-brand'"
              >
                {{ pinIndex(pin) }}
              </span>
              <span
                v-if="pinCommentCount(pin) > 0"
                class="absolute -right-2 -top-2 flex size-4 items-center justify-center rounded-full bg-[color:var(--color-surface)] text-[9px] font-bold text-ink ring-2 ring-white"
                aria-hidden="true"
              >
                {{ pinCommentCount(pin) }}
              </span>
            </button>

            <button
              v-else
              type="button"
              class="absolute -translate-x-1/2 -translate-y-full transform rounded-full text-white shadow-md transition hover:scale-110"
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
              <span class="flex size-7 items-center justify-center text-sm font-bold leading-none">
                {{ pinIndex(pin) }}
              </span>
              <span
                v-if="pinCommentCount(pin) > 0"
                class="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-[color:var(--color-surface)] text-[9px] font-bold text-ink ring-2 ring-white"
                aria-hidden="true"
              >
                {{ pinCommentCount(pin) }}
              </span>
            </button>
          </template>

          <!-- Live drag preview rectangle -->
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
        </div>

        <!-- Mode hints -->
        <div
          v-if="activeSnapshot && activeSnapshot.status === 'ready' && mode === 'pin' && !creating"
          class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-slate-900/85 px-3 py-1 text-sm text-white shadow"
        >
          Click to drop a pin
        </div>
        <div
          v-else-if="
            activeSnapshot &&
            activeSnapshot.status === 'ready' &&
            mode === 'region' &&
            !creating &&
            !dragging
          "
          class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-slate-900/85 px-3 py-1 text-sm text-white shadow"
        >
          Click and drag to outline a region
        </div>
      </div>

      <!-- Pin thread side panel — sibling of the canvas column,
           parented to the body row. Positioned absolute on the
           body row's `relative` box, so top-0/bottom-0 spans the
           visible body height regardless of how far the canvas
           has been scrolled. Previously this lived inside the
           scroll container, which made it scroll out of view on
           tall snapshots. -->
      <aside
        v-if="activePin"
        class="absolute bottom-0 right-0 top-0 z-20 flex w-96 flex-col overflow-y-auto border-l border-[color:var(--color-rule)] bg-[color:var(--color-surface)] shadow-lg"
      >
        <header
          class="flex items-center justify-between gap-2 border-b border-[color:var(--color-rule)] px-4 py-2"
        >
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <span
              class="flex size-6 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
              :class="activePin.resolved ? 'bg-emerald-500' : 'bg-brand'"
            >
              {{ pinIndex(activePin) }}
            </span>
            <div class="min-w-0 flex-1">
              <p
                class="truncate text-md font-medium text-ink"
                :class="{ 'italic text-muted': !activePin.label }"
                :title="activePin.label ?? ''"
              >
                {{ activePin.label || (activePin.resolved ? 'Resolved pin' : 'Pin') }}
              </p>
              <p v-if="activePin.label && activePin.resolved" class="text-[10px] text-emerald-600">
                Resolved
              </p>
            </div>
          </div>
          <button
            type="button"
            class="rounded-md p-1.5 text-muted transition hover:bg-[color:var(--color-surface-2)] hover:text-ink"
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
            class="rounded-md border border-[color:var(--color-rule)] px-3 py-1 text-sm font-medium text-ink transition hover:border-brand hover:text-brand"
            @click="toggleResolved(activePin)"
          >
            {{ activePin.resolved ? 'Reopen' : 'Mark resolved' }}
          </button>
          <button
            v-if="isOwner"
            type="button"
            class="rounded-md border border-red-200 px-3 py-1 text-sm font-medium text-red-700 transition hover:bg-red-50"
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

    <!-- Name-this-pin modal — opens after a click (Pin mode) or the
         release of a region drag, before the row is inserted. The
         label becomes how the pin reads in the workspace pins
         panel; we hold the geometry locally until submit. -->
    <Teleport to="body">
      <div
        v-if="pendingPin"
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40"
        @click.self="!creating && cancelNamePin()"
      >
        <div class="w-full max-w-md rounded-lg bg-[color:var(--color-surface)] p-5 shadow-xl">
          <h2 class="text-lg font-semibold text-ink">
            Name this {{ pendingPin.kind === 'region' ? 'region' : 'pin' }}
          </h2>
          <p class="mt-1 text-sm text-muted">
            A short, scannable label (max 80 chars). Shows up in the pins panel and the thread
            header so you can find it later.
          </p>
          <form class="mt-4 flex flex-col gap-3" @submit.prevent="submitNamePin">
            <label class="flex flex-col gap-1 text-sm text-muted">
              <span>Name</span>
              <input
                ref="namePinInputRef"
                v-model="pendingLabel"
                type="text"
                required
                maxlength="80"
                placeholder="e.g. Hero CTA misalignment"
                class="rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-1.5 text-md outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                :disabled="creating"
                @keydown.escape.prevent="cancelNamePin"
              />
            </label>

            <p
              v-if="namePinError"
              class="rounded-md bg-red-50 px-2 py-1 text-sm text-red-700"
              role="alert"
            >
              {{ namePinError }}
            </p>

            <div class="mt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                class="rounded-md px-3 py-1.5 text-md text-muted transition hover:bg-[color:var(--color-surface-2)]"
                :disabled="creating"
                @click="cancelNamePin"
              >
                Cancel
              </button>
              <button
                type="submit"
                class="btn-primary px-3 py-1.5 text-md"
                :disabled="creating || !pendingLabel.trim()"
              >
                {{ creating ? 'Creating…' : 'Create' }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>

    <!-- Capture modal -->
    <Teleport to="body">
      <div
        v-if="captureOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40"
        @click.self="!capturing && closeCapture()"
      >
        <div class="w-full max-w-md rounded-lg bg-[color:var(--color-surface)] p-5 shadow-xl">
          <h2 class="text-lg font-semibold text-ink">Capture a page</h2>
          <p class="mt-1 text-sm text-muted">
            Screenshots a URL into a snapshot you can pin comments on. Capture takes 5–15 seconds.
          </p>

          <form class="mt-4 flex flex-col gap-3" @submit.prevent="submitCapture">
            <label class="flex flex-col gap-1 text-sm text-muted">
              <span>URL</span>
              <input
                v-model="captureUrl"
                type="url"
                required
                placeholder="https://example.com"
                class="rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-1.5 text-md outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                :disabled="capturing"
              />
            </label>
            <label class="flex flex-col gap-1 text-sm text-muted">
              <span>Title <span class="text-slate-400">(optional)</span></span>
              <input
                v-model="captureTitle"
                type="text"
                placeholder="e.g. Homepage with hero, Cart with 3 items"
                class="rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-1.5 text-md outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                :disabled="capturing"
              />
            </label>

            <p
              v-if="captureError"
              class="rounded-md bg-red-50 px-2 py-1 text-sm text-red-700"
              role="alert"
            >
              {{ captureError }}
            </p>

            <div class="mt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                class="rounded-md px-3 py-1.5 text-md text-muted transition hover:bg-[color:var(--color-surface-2)]"
                :disabled="capturing"
                @click="closeCapture"
              >
                Cancel
              </button>
              <button
                type="submit"
                class="btn-primary px-3 py-1.5 text-md"
                :disabled="capturing || !captureUrl.trim()"
              >
                {{ capturing ? 'Capturing…' : 'Capture' }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>
  </div>
</template>
