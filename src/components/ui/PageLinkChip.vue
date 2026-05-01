<script setup lang="ts">
/**
 * NodeView component for the `pageLink` Tiptap node. Rendered inline
 * inside the editor — clicking it routes to the linked page via the
 * standard ?p=<id> query param.
 *
 * The page title is reactive on the pages store so renaming a page
 * updates every chip pointing at it without re-saving the host doc.
 * If the linked page has been deleted (or was never loaded), we render
 * a muted "Untitled" so the chip is still visible and dismissable.
 */
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NodeViewWrapper } from '@tiptap/vue-3'
import { usePagesStore } from '@/stores/pages'

// Tiptap NodeViewProps — we only need the node attrs here.
const props = defineProps<{
  node: { attrs: { pageId: string | null } }
}>()

const route = useRoute()
const router = useRouter()
const pages = usePagesStore()

const linked = computed(() => {
  if (!props.node.attrs.pageId) return null
  return pages.list.find((p) => p.id === props.node.attrs.pageId) ?? null
})

const title = computed(() => linked.value?.title || 'Untitled page')

function open() {
  const pageId = props.node.attrs.pageId
  if (!pageId) return
  const wsId = String(route.params.id ?? '')
  if (!wsId) return
  router.replace({
    name: 'workspace-section',
    params: { id: wsId, section: 'pages' },
    query: { p: pageId },
  })
}
</script>

<template>
  <NodeViewWrapper as="span" class="inline-block">
    <button
      type="button"
      class="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-sm font-medium text-ink transition hover:bg-slate-200"
      :class="{ 'italic text-muted': !linked }"
      @click="open"
    >
      <span aria-hidden="true">📄</span>
      <span class="underline decoration-slate-300 decoration-1 underline-offset-2">
        {{ title }}
      </span>
    </button>
  </NodeViewWrapper>
</template>
