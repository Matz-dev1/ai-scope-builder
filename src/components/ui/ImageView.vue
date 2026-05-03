<script setup lang="ts">
/**
 * NodeView for the `image` block. Two states in one component:
 *
 *  1. Empty placeholder — the node is freshly inserted (no src, no
 *     storagePath). Renders an inline picker with a URL field and a
 *     drag-drop zone. Choosing either path calls updateAttributes()
 *     to populate the node, which flips us to state 2.
 *
 *  2. Resolved image — the node has either an external src or a
 *     storagePath in our workspace bucket. Stored uploads need to be
 *     signed before <img> can render; we resolve once on mount and
 *     re-resolve when storagePath changes.
 *
 * Storing the storagePath (rather than a long-lived URL) means the
 * image keeps working even after signed-URL TTLs expire — every load
 * re-signs against the live bucket.
 */
import { computed, inject, onMounted, ref, watch, type ComputedRef } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import type { Editor } from '@tiptap/core'
import { useFilesStore } from '@/stores/files'
import type { FileParentType } from '@/stores/files'
import ImageLightbox from '@/components/ui/ImageLightbox.vue'

interface ImageAttrs {
  src: string | null
  storagePath: string | null
  alt: string | null
}

interface UploadContext {
  workspaceId: string
  parentType: FileParentType
  parentId: string
}

// Tiptap NodeView props subset. `getPos` + `editor` are required for
// the new "insert paragraph above/below" affordances; `node.nodeSize`
// lets us compute the position just past the block.
const props = defineProps<{
  node: { attrs: ImageAttrs; nodeSize: number }
  updateAttributes: (attrs: Partial<ImageAttrs>) => void
  deleteNode: () => void
  editor: Editor
  getPos: () => number | undefined
}>()

const files = useFilesStore()

const editable = computed(() => props.editor.isEditable)

// RichEditor provides this. It carries whatever the host editor
// wants uploads to attach to: a page, a task, etc. Null when the
// editor isn't in a context that supports uploads (or hasn't been
// configured to). URL paste still works without it.
const uploadCtx = inject<ComputedRef<UploadContext | null>>('asbImageUploadContext')

// ---------- resolved src ----------
// Public-internet URLs (state 2a) render as-is; storagePath uploads
// (state 2b) need a signed URL we re-fetch on mount and on path
// change. Failing to resolve = treat the chip as broken (state 3).
const resolvedSrc = ref<string | null>(null)
const resolveError = ref<string | null>(null)

// Monotonically-increasing token incremented on every resolve()
// call. The async path captures the token at start and only writes
// resolvedSrc when its captured token still matches the latest. If
// the user pastes a URL then immediately switches to upload, the
// pasted-URL resolve and the upload resolve race; without this
// guard the paste-URL resolve could resolve last and overwrite the
// upload's signed URL with a stale value.
let resolveEpoch = 0

async function resolve() {
  const epoch = ++resolveEpoch
  resolveError.value = null
  if (props.node.attrs.src) {
    if (epoch !== resolveEpoch) return
    resolvedSrc.value = props.node.attrs.src
    return
  }
  if (props.node.attrs.storagePath) {
    const url = await files.signedUrl(props.node.attrs.storagePath)
    if (epoch !== resolveEpoch) return
    if (url) {
      resolvedSrc.value = url
    } else {
      resolveError.value = 'Image unavailable'
      resolvedSrc.value = null
    }
    return
  }
  if (epoch !== resolveEpoch) return
  resolvedSrc.value = null
}

onMounted(resolve)
watch(
  () => [props.node.attrs.src, props.node.attrs.storagePath],
  () => {
    void resolve()
  },
)

const isEmpty = computed(() => !props.node.attrs.src && !props.node.attrs.storagePath)

// ---------- URL path ----------
const urlDraft = ref('')
function commitUrl() {
  const next = urlDraft.value.trim()
  if (!next) return
  props.updateAttributes({ src: next, storagePath: null })
}

// ---------- file-upload path ----------
const uploading = ref(false)
const uploadError = ref<string | null>(null)
const dropActive = ref(false)
const fileInputRef = ref<HTMLInputElement | null>(null)

function pickFile() {
  fileInputRef.value?.click()
}

async function uploadFile(file: File) {
  if (uploading.value) return
  uploadError.value = null
  if (!file.type.startsWith('image/')) {
    uploadError.value = 'Only image files are supported here.'
    return
  }
  const ctx = uploadCtx?.value
  if (!ctx) {
    uploadError.value = 'Uploads not available in this editor. Paste an image URL instead.'
    return
  }
  uploading.value = true
  try {
    const rec = await files.upload(file, {
      workspaceId: ctx.workspaceId,
      parentType: ctx.parentType,
      parentId: ctx.parentId,
    })
    props.updateAttributes({ src: null, storagePath: rec.storage_path })
  } catch (err) {
    uploadError.value = err instanceof Error ? err.message : 'Upload failed'
  } finally {
    uploading.value = false
  }
}

function onFileChange(e: Event) {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  if (file) void uploadFile(file)
  target.value = ''
}

function onDrop(e: DragEvent) {
  e.preventDefault()
  dropActive.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) void uploadFile(file)
}

// ---------- lightbox ----------
const lightboxOpen = ref(false)
function openLightbox() {
  if (!resolvedSrc.value) return
  lightboxOpen.value = true
}

/**
 * Click handler for the hover-revealed strips above + below the
 * image. Inserts a fresh empty paragraph at the matching edge and
 * focuses it. Without this, the only way to add content above or
 * below an image was the drag-handle "..." menu — easy to miss,
 * heavy for what should be a one-click action. Mirrors the
 * affordance we add to CodeBlockView for the same reason.
 */
function insertParagraphAt(edge: 'before' | 'after') {
  const pos = props.getPos()
  if (pos === undefined) return
  const target = edge === 'after' ? pos + props.node.nodeSize : pos
  props.editor
    .chain()
    .insertContentAt(target, { type: 'paragraph' })
    .focus(target + 1)
    .run()
}
</script>

<template>
  <NodeViewWrapper as="div" class="my-3">
    <!-- Top click strip — hover reveals a brand-tinted hairline so
         the user discovers it; click inserts a paragraph above the
         image and focuses there. Editable views only — read-only
         viewers can't insert content. Hidden when the image is in
         its empty/placeholder state (the picker is itself the
         interactive surface). -->
    <div
      v-if="editable && !isEmpty"
      class="group/edge flex h-2 cursor-text items-center"
      :title="'Click to insert a line above'"
      @click.stop="insertParagraphAt('before')"
    >
      <span
        aria-hidden="true"
        class="block h-px w-full origin-center scale-y-0 bg-[color:var(--color-brand)] opacity-0 transition group-hover/edge:scale-y-100 group-hover/edge:opacity-50"
      />
    </div>
    <!-- State 1: empty placeholder picker -->
    <div
      v-if="isEmpty && editable"
      class="rounded-lg border border-dashed border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] p-3"
    >
      <p class="mb-2 text-sm font-medium text-muted">Add an image</p>

      <div class="flex flex-col gap-2 sm:flex-row">
        <!-- URL -->
        <form class="flex flex-1 gap-2" @submit.prevent="commitUrl">
          <input
            v-model="urlDraft"
            type="url"
            placeholder="Paste an image URL"
            class="min-w-0 flex-1 rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-1 text-md outline-none focus:ring-2 focus:ring-brand/20"
          />
          <button type="submit" class="btn-primary px-3 py-1 text-md" :disabled="!urlDraft.trim()">
            Embed
          </button>
        </form>

        <!-- Upload / drop -->
        <div
          class="flex flex-1 cursor-pointer items-center justify-center rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-1 text-center text-md transition"
          :class="
            dropActive
              ? 'border-brand bg-brand/5 text-brand'
              : 'text-muted hover:border-brand hover:text-brand'
          "
          @click="pickFile"
          @dragenter.prevent="dropActive = true"
          @dragover.prevent="dropActive = true"
          @dragleave.prevent="dropActive = false"
          @drop="onDrop"
        >
          <span v-if="uploading">Uploading…</span>
          <span v-else>Drop file or click to upload</span>
        </div>
        <input
          ref="fileInputRef"
          type="file"
          accept="image/*"
          class="hidden"
          @change="onFileChange"
        />
      </div>

      <p v-if="uploadError" class="mt-2 text-sm text-red-600" role="alert">{{ uploadError }}</p>

      <button
        type="button"
        class="mt-2 text-sm text-muted underline-offset-2 hover:text-ink hover:underline"
        @click="deleteNode()"
      >
        Cancel
      </button>
    </div>

    <!-- State 1 (read-only) — guests just see a placeholder -->
    <div
      v-else-if="isEmpty"
      class="rounded-lg border border-dashed border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] px-3 py-4 text-center text-sm italic text-muted"
    >
      Empty image
    </div>

    <!-- State 3: error -->
    <div
      v-else-if="resolveError"
      class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-md text-red-700"
      role="alert"
    >
      {{ resolveError }}
    </div>

    <!-- State 2: rendered image. Click opens the lightbox for
         zoom + pan; that's the canonical way to interact with an
         embedded image in either edit or read-only mode. -->
    <div
      v-else-if="resolvedSrc"
      class="overflow-hidden rounded-lg border border-[color:var(--color-rule)]"
    >
      <img
        :src="resolvedSrc"
        :alt="node.attrs.alt ?? ''"
        class="block max-h-[70vh] w-full cursor-zoom-in object-contain transition hover:opacity-95"
        draggable="false"
        @click="openLightbox"
      />
    </div>

    <!-- Lightbox lives outside the rendered image div so its Teleport
         to body isn't competing with the editor's own stacking. -->
    <ImageLightbox
      :src="lightboxOpen ? resolvedSrc : null"
      :alt="node.attrs.alt"
      @close="lightboxOpen = false"
    />

    <!-- Bottom click strip — same as top, mirrors below the image. -->
    <div
      v-if="editable && !isEmpty"
      class="group/edge flex h-2 cursor-text items-center"
      :title="'Click to insert a line below'"
      @click.stop="insertParagraphAt('after')"
    >
      <span
        aria-hidden="true"
        class="block h-px w-full origin-center scale-y-0 bg-[color:var(--color-brand)] opacity-0 transition group-hover/edge:scale-y-100 group-hover/edge:opacity-50"
      />
    </div>
  </NodeViewWrapper>
</template>
