<script setup lang="ts">
/**
 * Pages section — list on the left, editor on the right.
 *
 * The active page lives in the URL as `?p=<id>` so it's bookmarkable and
 * survives reloads. Selecting an entry in PagesList pushes a new query;
 * the editor reacts to props.pageId and the pages store keeps both
 * panes in sync via realtime.
 *
 * If the URL has no `?p` and there are pages loaded, we auto-select the
 * first one. If pages.list is still empty (loading or zero pages), we
 * just render the list — its empty state covers the "no pages yet" case.
 */
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { usePagesStore } from '@/stores/pages'
import PagesList from '@/components/pages/PagesList.vue'
import PageEditor from '@/components/pages/PageEditor.vue'

const props = defineProps<{
  workspaceId: string
  readOnly: boolean
}>()

const route = useRoute()
const router = useRouter()
const pages = usePagesStore()

/** Active page ID from the `?p=` query string, or null. */
const activePageId = computed<string | null>(() => {
  const raw = route.query.p
  if (typeof raw === 'string' && raw.length > 0) return raw
  return null
})

function selectPage(id: string) {
  router.replace({
    name: 'workspace-section',
    params: { id: props.workspaceId, section: 'pages' },
    query: id ? { p: id } : {},
  })
}

function clearPage() {
  router.replace({
    name: 'workspace-section',
    params: { id: props.workspaceId, section: 'pages' },
    query: {},
  })
}

// Auto-select the first page once the store list is populated and
// nothing is currently selected. Also re-runs if the active page gets
// deleted out from under us (id no longer in the list).
watch(
  [() => pages.list, activePageId],
  ([list, active]) => {
    if (list.length === 0) return
    if (active && list.some((p) => p.id === active)) return
    selectPage(list[0]!.id)
  },
  { immediate: true },
)
</script>

<template>
  <!-- At <md, render either the list OR the editor, not both. The
       list selects a page; the editor shows a back button to return
       to the list. At md+ the original two-pane layout. -->
  <div class="flex min-h-0 flex-1">
    <PagesList
      :workspace-id="workspaceId"
      :active-page-id="activePageId"
      :read-only="readOnly"
      :class="activePageId ? 'hidden md:flex' : 'flex'"
      @select="selectPage"
      @created="selectPage"
    />

    <div
      v-if="activePageId"
      class="flex min-w-0 flex-1 flex-col"
      :class="!activePageId && 'hidden md:flex'"
    >
      <button
        type="button"
        class="flex shrink-0 items-center gap-1 border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-2 text-sm font-medium text-muted hover:text-ink md:hidden"
        @click="clearPage"
      >
        <span aria-hidden="true">←</span>
        Back to pages
      </button>
      <PageEditor :page-id="activePageId" :workspace-id="workspaceId" :read-only="readOnly" />
    </div>

    <div v-else class="hidden flex-1 items-center justify-center text-md italic text-muted md:flex">
      <template v-if="pages.loading">Loading pages…</template>
      <template v-else-if="readOnly">No pages have been shared yet.</template>
      <template v-else>Create a page from the left to get started.</template>
    </div>
  </div>
</template>
