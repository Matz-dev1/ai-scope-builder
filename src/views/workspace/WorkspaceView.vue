<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { usePagesStore } from '@/stores/pages'
import PageSidebar from '@/components/workspace/PageSidebar.vue'

const route = useRoute()
const router = useRouter()
const workspaces = useWorkspacesStore()
const pages = usePagesStore()

const workspace = ref<Workspace | null>(null)
const loading = ref(true)
const notFound = ref(false)

/** Active page within this workspace. Routing comes in Phase 2 §4.4 (tasks). */
const activePageId = ref<string | null>(null)

const id = computed(() => String(route.params.id))

const activePage = computed(() => pages.list.find((p) => p.id === activePageId.value) ?? null)

async function load() {
  loading.value = true
  notFound.value = false
  workspace.value = null
  activePageId.value = null
  const found = await workspaces.getById(id.value)
  if (!found) {
    notFound.value = true
  } else {
    workspace.value = found
  }
  loading.value = false
}

function onSelectPage(pageId: string) {
  activePageId.value = pageId || null
}

onMounted(load)
watch(id, load)
</script>

<template>
  <div class="min-h-screen bg-slate-50">
    <!-- Loading -->
    <div v-if="loading" class="flex h-screen items-center justify-center text-sm text-muted">
      Loading workspace…
    </div>

    <!-- Not found / no access -->
    <div
      v-else-if="notFound"
      class="flex h-screen flex-col items-center justify-center gap-3 text-center"
    >
      <p class="text-lg font-medium text-ink">Workspace not found</p>
      <p class="max-w-sm text-sm text-muted">
        It may have been deleted, or you don't have access to it.
      </p>
      <button
        type="button"
        class="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90"
        @click="router.replace('/')"
      >
        Back to dashboard
      </button>
    </div>

    <!-- Shell -->
    <div v-else-if="workspace" class="flex h-screen">
      <!-- Sidebar -->
      <aside class="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div class="flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 px-4">
          <button
            type="button"
            class="text-sm text-muted transition hover:text-ink"
            aria-label="Back to dashboard"
            @click="router.push('/')"
          >
            ← Workspaces
          </button>
        </div>
        <PageSidebar
          :workspace-id="workspace.id"
          :active-page-id="activePageId"
          @select="onSelectPage"
        />
      </aside>

      <!-- Main -->
      <div class="flex min-w-0 flex-1 flex-col">
        <header
          class="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-6"
        >
          <div class="min-w-0">
            <h1 class="truncate font-semibold text-ink">{{ workspace.name }}</h1>
            <p v-if="workspace.staging_url" class="truncate text-xs text-muted">
              {{ workspace.staging_url }}
            </p>
          </div>
          <span class="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
            Phase 2 — pages ready · tasks next
          </span>
        </header>

        <section class="flex flex-1 items-center justify-center px-6">
          <div v-if="activePage" class="max-w-md text-center">
            <p class="text-sm font-medium text-ink">{{ activePage.title }}</p>
            <p class="mt-1 text-sm text-muted">
              Tasks for this page render here in §4.4. For now, the page exists and pin position is
              persisted on drag.
            </p>
          </div>
          <div v-else class="max-w-md text-center">
            <p class="text-sm font-medium text-ink">No page selected</p>
            <p class="mt-1 text-sm text-muted">
              Create a page in the sidebar to start organizing tasks.
            </p>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
