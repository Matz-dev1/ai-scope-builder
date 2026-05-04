<script setup lang="ts">
/**
 * Pages section — list on the left, editor on the right.
 *
 * The active page lives in the URL as `?p=<id>` so it's bookmarkable and
 * survives reloads. Selecting an entry in PagesList pushes a new query;
 * the editor reacts to props.pageId and the pages store keeps both
 * panes in sync via realtime.
 *
 * No active page = welcome panel. Previously this view auto-selected
 * pages.list[0] whenever `?p=` was unset, which made the breadcrumb
 * "Pages" link useless (clicking it from a deep page just snapped
 * back to the same first page). Now we render an explicit empty
 * state with an "open or create a page" hint, and only auto-clear
 * `?p=` when the active page gets deleted out from under us.
 */
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft } from 'lucide-vue-next'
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

// Clear `?p=` if the active page gets deleted out from under us
// (id no longer present in the list). DON'T auto-select a fallback
// — let the empty-state panel render so the user picks intentionally
// rather than landing on a random page.
watch(
  [() => pages.list, activePageId],
  ([list, active]) => {
    if (!active) return
    if (list.length === 0) return
    if (list.some((p) => p.id === active)) return
    clearPage()
  },
  { immediate: true },
)
</script>

<template>
  <!-- At <lg, render either the list OR the editor, not both. The
       list selects a page; the editor shows a back button to return
       to the list. At lg+ the original two-pane layout. (Lifted
       from md to lg so tablets/small laptops avoid the cramped
       sidebar-plus-editor split that wastes ~280px on the list.) -->
  <div class="flex min-h-0 flex-1">
    <PagesList
      :workspace-id="workspaceId"
      :active-page-id="activePageId"
      :read-only="readOnly"
      :class="activePageId ? 'hidden lg:flex' : 'flex'"
      @select="selectPage"
      @created="selectPage"
    />

    <div
      v-if="activePageId"
      class="flex min-w-0 flex-1 flex-col"
      :class="!activePageId && 'hidden lg:flex'"
    >
      <button
        type="button"
        class="flex shrink-0 items-center gap-1 border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-2 text-sm font-medium text-muted hover:text-ink lg:hidden"
        @click="clearPage"
      >
        <ArrowLeft aria-hidden="true" :size="14" :stroke-width="2" />
        Back to pages
      </button>
      <PageEditor :page-id="activePageId" :workspace-id="workspaceId" :read-only="readOnly" />
    </div>

    <!-- Empty-state welcome panel. Reached when the user lands on
         /w/<id>/pages without ?p= (cold load OR clicked the "Pages"
         breadcrumb crumb from a deep page). Mirrors the friendly-but-
         pointing-to-the-list affordance Notion uses for "no doc
         selected". Hidden at <lg because the mobile layout shows the
         list-only view in that state instead. -->
    <div
      v-else
      class="hidden flex-1 items-center justify-center bg-[color:var(--color-surface-2)] px-6 lg:flex"
    >
      <div
        class="mesh-gradient max-w-md rounded-xl p-8 text-center shadow-lg ring-1 ring-[color:var(--color-rule)]"
      >
        <template v-if="pages.loading">
          <p class="text-md italic text-muted">Loading pages…</p>
        </template>
        <template v-else-if="readOnly">
          <p class="text-base font-medium text-ink">No page open</p>
          <p class="mt-1 text-sm text-muted">Pick one from the list on the left to read along.</p>
        </template>
        <template v-else>
          <p class="text-base font-medium text-ink">No page open</p>
          <p class="mt-1 text-sm text-muted">
            Pick one from the list on the left, or create a new page to start writing.
          </p>
        </template>
      </div>
    </div>
  </div>
</template>
