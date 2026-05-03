<script setup lang="ts">
/**
 * Files — flat browse view of every file in the workspace,
 * regardless of which task / page / pin it was attached to.
 * Useful as a single index when the freelancer / client wants
 * "everything in one place".
 *
 * Read-only browse for v1. Workspace-level uploads (NULL parent)
 * aren't surfaced here — files are still attached via
 * FileDropzone in tasks / future page-image uploads / preview pin
 * captures. Adding "+ Upload" in this section would mean letting
 * users create unanchored files that don't belong to anything;
 * deferred until there's a clear use case.
 *
 * Each file shows:
 *   - thumbnail for images, file-type chip otherwise
 *   - filename (last segment of storage_path)
 *   - parent badge (Task / Pin / Page / unattached)
 *   - upload time
 *   - Download button (signs a URL, opens in new tab)
 *   - Delete button (owner only)
 *
 * Search box filters by filename (case-insensitive).
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useFilesStore, type FileRecord } from '@/stores/files'
import { formatRelTime } from '@/lib/time'

const props = defineProps<{
  workspaceId: string
  isOwner: boolean
  readOnly: boolean
}>()

const files = useFilesStore()

onMounted(() => {
  files.loadAllForWorkspace(props.workspaceId).catch((e) => {
    console.error('[FilesSection] loadAllForWorkspace failed', e)
  })
})

watch(
  () => props.workspaceId,
  (next, prev) => {
    if (next && next !== prev) {
      files.loadAllForWorkspace(next).catch((e) => {
        console.error('[FilesSection] loadAllForWorkspace failed', e)
      })
    }
  },
)

const list = computed<FileRecord[]>(() => files.byWorkspace[props.workspaceId] ?? [])

// ---------- search / filter ----------
const query = ref('')
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return list.value
  return list.value.filter((f) => filenameOf(f).toLowerCase().includes(q))
})

// ---------- helpers ----------
function filenameOf(f: FileRecord): string {
  const last = f.storage_path.split('/').pop() ?? f.storage_path
  return last
}

function isImage(f: FileRecord): boolean {
  return (f.mime ?? '').startsWith('image/')
}

function fileSize(bytes: number | null): string {
  if (bytes == null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const PARENT_BADGE: Record<string, { label: string; className: string }> = {
  task: { label: 'Task', className: 'bg-blue-100 text-blue-800' },
  pin: { label: 'Pin', className: 'bg-purple-100 text-purple-800' },
  page: { label: 'Page', className: 'bg-amber-100 text-amber-800' },
  ai_message: { label: 'AI', className: 'bg-slate-200 text-[color:var(--color-ink)]' },
}
const UNATTACHED_BADGE = {
  label: 'Unattached',
  className: 'bg-[color:var(--color-surface-2)] text-muted',
}

function parentBadge(f: FileRecord) {
  if (!f.parent_type) return UNATTACHED_BADGE
  return PARENT_BADGE[f.parent_type] ?? UNATTACHED_BADGE
}

// ---------- thumbnail signed URLs ----------
// Sign image URLs lazily so we don't fire 100 round-trips on a
// big workspace. Keyed by storage_path; signed for 1h.
const thumbUrls = ref<Record<string, string>>({})
const thumbLoading = ref<Record<string, boolean>>({})

async function ensureThumb(f: FileRecord) {
  if (!isImage(f)) return
  if (thumbUrls.value[f.storage_path]) return
  if (thumbLoading.value[f.storage_path]) return
  thumbLoading.value = { ...thumbLoading.value, [f.storage_path]: true }
  const url = await files.signedUrl(f.storage_path)
  if (url) thumbUrls.value = { ...thumbUrls.value, [f.storage_path]: url }
  thumbLoading.value = { ...thumbLoading.value, [f.storage_path]: false }
}

// Trigger thumbnail loads when the visible list changes.
watch(filtered, (next) => next.forEach(ensureThumb), { immediate: true })

// ---------- actions ----------
async function download(f: FileRecord) {
  const filename = filenameOf(f)
  // Pass `filename` to signedUrl so Supabase appends ?download=<name>,
  // which makes Storage respond with Content-Disposition: attachment.
  // Without that header the browser would still render images / PDFs
  // inline regardless of the <a download> attribute on cross-origin
  // URLs (Chrome/Firefox security policy).
  const url = await files.signedUrl(f.storage_path, 60, filename)
  if (!url) {
    alert('Could not generate a download link.')
    return
  }
  // Programmatic anchor click triggers the native save flow without
  // spawning a tab. The element never enters the document tree
  // visibly — append → click → remove in the same tick.
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

async function deleteFile(f: FileRecord) {
  if (!props.isOwner) return
  if (!confirm(`Delete "${filenameOf(f)}"? This cannot be undone.`)) return
  try {
    await files.remove(f)
  } catch (err) {
    console.error('[files] remove failed:', err)
  }
}
</script>

<template>
  <div
    class="flex h-full min-w-0 flex-1 flex-col overflow-y-auto bg-[color:var(--color-surface-2)]"
  >
    <header
      class="flex shrink-0 flex-wrap items-center gap-3 border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-4 py-2"
    >
      <div class="flex items-baseline gap-2">
        <h1 class="text-base font-semibold text-ink">Files</h1>
        <span class="text-sm text-muted">
          {{ list.length }}
          file<span v-if="list.length !== 1">s</span>
        </span>
      </div>
      <input
        v-model="query"
        type="search"
        placeholder="Search by filename"
        class="ml-auto w-64 max-w-full rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-1.5 text-md outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
      />
    </header>

    <div class="flex-1 px-5 py-4">
      <p v-if="files.loading && list.length === 0" class="text-md italic text-muted">Loading…</p>
      <p v-else-if="files.error" class="rounded-md bg-red-50 px-3 py-2 text-md text-red-700">
        {{ files.error }}
      </p>
      <p v-else-if="filtered.length === 0 && query" class="text-md italic text-muted">
        No files match "{{ query }}".
      </p>
      <p v-else-if="filtered.length === 0" class="text-md italic text-muted">
        No files yet. Upload them by attaching to a task, page, or preview pin.
      </p>

      <ul v-else class="flex flex-col gap-1">
        <li
          v-for="f in filtered"
          :key="f.id"
          class="flex items-center gap-3 rounded-md bg-[color:var(--color-surface)] px-3 py-2 ring-1 ring-[color:var(--color-rule)] transition hover:ring-brand"
        >
          <!-- Thumbnail / type chip -->
          <div
            class="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[color:var(--color-surface-2)] text-[10px] font-medium uppercase text-muted"
          >
            <img
              v-if="isImage(f) && thumbUrls[f.storage_path]"
              :src="thumbUrls[f.storage_path]"
              :alt="filenameOf(f)"
              class="size-full object-cover"
              draggable="false"
            />
            <span v-else-if="isImage(f)" class="text-slate-400">…</span>
            <span v-else>
              {{ (filenameOf(f).split('.').pop() ?? 'bin').slice(0, 4) }}
            </span>
          </div>

          <!-- Name + meta -->
          <div class="min-w-0 flex-1">
            <p class="truncate text-md font-medium text-ink" :title="filenameOf(f)">
              {{ filenameOf(f) }}
            </p>
            <p class="flex items-center gap-2 truncate text-sm text-muted">
              <span
                class="rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide"
                :class="parentBadge(f).className"
              >
                {{ parentBadge(f).label }}
              </span>
              <span>{{ formatRelTime(f.created_at) }}</span>
              <span v-if="f.size_bytes != null">· {{ fileSize(f.size_bytes) }}</span>
              <span v-if="f.mime">· {{ f.mime }}</span>
            </p>
          </div>

          <!-- Actions -->
          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              class="rounded-md border border-[color:var(--color-rule)] px-2 py-1 text-sm font-medium text-ink transition hover:border-brand hover:text-brand"
              @click="download(f)"
            >
              Download
            </button>
            <button
              v-if="isOwner"
              type="button"
              class="rounded-md border border-red-200 px-2 py-1 text-sm font-medium text-red-700 transition hover:bg-red-50"
              @click="deleteFile(f)"
            >
              Delete
            </button>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
