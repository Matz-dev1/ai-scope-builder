<script setup lang="ts">
import { computed, inject, onMounted, ref, watch, type ComputedRef } from 'vue'
import { useFilesStore, type FileParentType, type FileRecord } from '@/stores/files'
import { useConfirm } from '@/composables/useConfirm'

const confirm = useConfirm()

const props = defineProps<{
  workspaceId: string
  parentType: FileParentType
  parentId: string
}>()

const files = useFilesStore()

// Provided by WorkspaceView. Hides the upload affordance for
// viewers (rank 1 — they can't upload because RLS files-insert
// policy requires can_comment). Default true if no provider.
const canComment = inject<ComputedRef<boolean> | undefined>('asbCanComment', undefined)
const allowUpload = computed(() => canComment?.value ?? true)

// Inline computed so the binding tracks props.parentType /
// .parentId reactively. files.listFor() captures its arguments at
// call time, so using it here would have shown the FIRST parent's
// files forever even after the parent prop changed (same bug we
// fixed in CommentThread).
const list = computed(() => {
  const k = `${props.parentType}:${props.parentId}`
  return files.byParent[k] ?? []
})

onMounted(() => {
  files.loadFor(props.parentType, props.parentId).catch((e) => {
    console.error('[FileDropzone] loadFor failed', e)
  })
})

watch(
  () => [props.parentType, props.parentId],
  ([nextType, nextId], [prevType, prevId]) => {
    if (nextType !== prevType || nextId !== prevId) {
      files.loadFor(nextType as FileParentType, nextId).catch((e) => {
        console.error('[FileDropzone] loadFor failed', e)
      })
    }
  },
)

// ---------- upload UI ----------
const dragOver = ref(false)
const uploading = ref(false)
const uploadError = ref('')

async function handleFiles(fileList: FileList | File[]) {
  if (!fileList.length || uploading.value) return
  uploading.value = true
  uploadError.value = ''
  try {
    for (const file of fileList) {
      await files.upload(file, {
        workspaceId: props.workspaceId,
        parentType: props.parentType,
        parentId: props.parentId,
      })
    }
  } catch (err) {
    uploadError.value = err instanceof Error ? err.message : 'Upload failed'
  } finally {
    uploading.value = false
  }
}

function onDrop(e: DragEvent) {
  dragOver.value = false
  const dropped = e.dataTransfer?.files
  if (dropped && dropped.length) handleFiles(dropped)
}

function onPickerChange(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files) handleFiles(input.files)
  // Reset so the same file can be re-uploaded.
  input.value = ''
}

async function onRemove(file: FileRecord) {
  const ok = await confirm({ title: 'Delete this attachment?', danger: true })
  if (!ok) return
  try {
    await files.remove(file)
  } catch (err) {
    console.error('[files] remove failed:', err)
  }
}

// ---------- previews ----------
/** Map file id -> resolved signed URL. Refreshed on file list change. */
const signedUrls = ref<Record<string, string>>({})

watch(
  list,
  async (next) => {
    const newMap: Record<string, string> = {}
    await Promise.all(
      next.map(async (f) => {
        const existing = signedUrls.value[f.id]
        if (existing) {
          newMap[f.id] = existing
          return
        }
        const url = await files.signedUrl(f.storage_path)
        if (url) newMap[f.id] = url
      }),
    )
    signedUrls.value = newMap
  },
  { immediate: true },
)

function kindOf(file: FileRecord): 'image' | 'video' | 'audio' | 'other' {
  const m = file.mime ?? ''
  if (m.startsWith('image/')) return 'image'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('audio/')) return 'audio'
  return 'other'
}

function fileName(file: FileRecord): string {
  // storage_path = "<workspace_id>/<file_id>.<ext>" — there's no original
  // name in the DB. Show "<file_id>.<ext>" so the user can at least tell
  // them apart. Phase 2.5+ will store the original name in metadata.
  const slash = file.storage_path.lastIndexOf('/')
  return slash >= 0 ? file.storage_path.slice(slash + 1) : file.storage_path
}

function humanSize(bytes: number | null): string {
  if (bytes == null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const hasFiles = computed(() => list.value.length > 0)
</script>

<template>
  <section class="flex flex-col gap-3">
    <header class="flex items-baseline justify-between">
      <p class="text-sm font-semibold uppercase tracking-wider text-muted">Attachments</p>
      <p v-if="hasFiles" class="text-sm text-muted">
        {{ list.length }} file<span v-if="list.length !== 1">s</span>
      </p>
    </header>

    <!-- Existing files -->
    <ul v-if="hasFiles" class="grid grid-cols-2 gap-2">
      <li
        v-for="file in list"
        :key="file.id"
        class="group relative overflow-hidden rounded-lg ring-1 ring-[color:var(--color-rule)]"
      >
        <div class="aspect-video bg-[color:var(--color-surface-2)]">
          <template v-if="kindOf(file) === 'image' && signedUrls[file.id]">
            <img
              :src="signedUrls[file.id]"
              :alt="fileName(file)"
              class="h-full w-full object-cover"
              loading="lazy"
            />
          </template>
          <template v-else-if="kindOf(file) === 'video' && signedUrls[file.id]">
            <video
              :src="signedUrls[file.id]"
              class="h-full w-full object-cover"
              controls
              preload="metadata"
            />
          </template>
          <template v-else-if="kindOf(file) === 'audio' && signedUrls[file.id]">
            <div class="flex h-full items-center justify-center px-2">
              <audio :src="signedUrls[file.id]" controls class="w-full" />
            </div>
          </template>
          <template v-else>
            <div class="flex h-full flex-col items-center justify-center text-muted">
              <span class="text-2xl" aria-hidden="true">📄</span>
              <span class="mt-1 text-[10px] uppercase">{{ file.mime ?? 'file' }}</span>
            </div>
          </template>
        </div>

        <div
          class="flex items-center justify-between gap-1 border-t border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-1"
        >
          <a
            v-if="signedUrls[file.id]"
            :href="signedUrls[file.id]"
            :download="fileName(file)"
            target="_blank"
            rel="noopener"
            class="min-w-0 flex-1 truncate text-sm text-muted hover:text-brand"
            :title="fileName(file)"
          >
            {{ fileName(file) }}
          </a>
          <span v-else class="min-w-0 flex-1 truncate text-sm text-muted">
            {{ fileName(file) }}
          </span>
          <span class="shrink-0 text-[10px] text-muted">{{ humanSize(file.size_bytes) }}</span>
          <button
            type="button"
            class="rounded p-0.5 text-muted opacity-0 transition hover:bg-[color:var(--color-surface-2)] hover:text-red-600 group-hover:opacity-100"
            aria-label="Delete attachment"
            title="Delete"
            @click="onRemove(file)"
          >
            ×
          </button>
        </div>
      </li>
    </ul>

    <!-- Dropzone -->
    <!-- Upload UI — hidden for viewers (canComment === false). They
         see attached files in the list above but no upload zone. -->
    <label
      v-if="allowUpload"
      class="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-center transition"
      :class="
        dragOver
          ? 'border-brand bg-brand/5 text-brand'
          : 'border-[color:var(--color-rule)] text-muted hover:border-brand/50 hover:bg-[color:var(--color-surface-2)]'
      "
      @dragenter.prevent="dragOver = true"
      @dragover.prevent="dragOver = true"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <input type="file" multiple class="sr-only" @change="onPickerChange" />
      <span class="text-md font-medium">
        {{ uploading ? 'Uploading…' : 'Drop files here or click to upload' }}
      </span>
      <span class="text-sm">Images, video, audio, anything else.</span>
    </label>

    <p v-if="uploadError && allowUpload" class="text-md text-red-600" role="alert">
      {{ uploadError }}
    </p>
  </section>
</template>
