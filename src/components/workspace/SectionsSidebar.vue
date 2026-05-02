<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Workspace } from '@/stores/workspaces'

const props = withDefaults(
  defineProps<{
    workspace: Workspace
    isOwner: boolean
    /** Rendered inside WorkspaceView's mobile drawer. Drops the
     * shrink-0 + h-full and lets the parent control sizing so the
     * sidebar doesn't fight the drawer's flex-1 layout. */
    mobile?: boolean
  }>(),
  { mobile: false },
)
const emit = defineEmits<{
  'open-invitations': []
}>()

const router = useRouter()
const route = useRoute()

interface Section {
  key: string
  label: string
  icon: string
  ownerOnly?: boolean
}

const SECTIONS: Section[] = [
  { key: 'tasks', label: 'Tasks', icon: '✓' },
  { key: 'pages', label: 'Pages', icon: '📄' },
  { key: 'files', label: 'Files', icon: '📁' },
  { key: 'preview', label: 'Live preview', icon: '🖥️' },
  { key: 'ai', label: 'AI co-pilot', icon: '🤖' },
  { key: 'settings', label: 'Settings', icon: '⚙️', ownerOnly: true },
]

const visibleSections = computed(() => SECTIONS.filter((s) => !s.ownerOnly || props.isOwner))

const activeSection = computed(() => (route.params.section as string | undefined) ?? 'tasks')

function selectSection(key: string) {
  router.push({
    name: 'workspace-section',
    params: { id: props.workspace.id, section: key },
  })
}
</script>

<template>
  <!-- Dark sections sidebar — matches the WorkspacesRail to give the
       whole left strip a dev-tool feel (Linear / Cursor / VS Code).
       Content stays light for readability. -->
  <aside
    class="flex flex-col bg-[color:var(--color-surface-dark)] text-[color:var(--color-ink-on-dark)]"
    :class="mobile ? 'w-full' : 'h-full w-56 shrink-0'"
  >
    <!-- Workspace header -->
    <header class="flex shrink-0 flex-col gap-0.5 border-b rule-on-dark px-3 py-3">
      <p
        class="truncate text-sm font-semibold text-[color:var(--color-ink-on-dark)]"
        :title="workspace.name"
      >
        {{ workspace.name }}
      </p>
      <p
        v-if="workspace.staging_url"
        class="truncate font-mono text-[10px] text-[color:var(--color-muted-on-dark)]"
        :title="workspace.staging_url"
      >
        {{ workspace.staging_url }}
      </p>
      <p v-else-if="!isOwner" class="text-[11px] italic text-[color:var(--color-muted-on-dark)]">
        Guest workspace
      </p>
    </header>

    <!-- Section nav -->
    <nav class="flex flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 py-2">
      <button
        v-for="s in visibleSections"
        :key="s.key"
        type="button"
        class="group relative flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition"
        :class="
          activeSection === s.key
            ? 'bg-[color:var(--color-surface)]/8 text-white'
            : 'text-[color:var(--color-muted-on-dark)] hover:bg-[color:var(--color-surface)]/5 hover:text-white'
        "
        @click="selectSection(s.key)"
      >
        <!-- Active indicator: a thin gradient bar on the left edge
             of the active item. Subtle but readable on dark. -->
        <span
          v-if="activeSection === s.key"
          aria-hidden="true"
          class="gradient-brand absolute inset-y-1 left-0 w-0.5 rounded-r"
        />
        <span aria-hidden="true" class="text-base leading-none">{{ s.icon }}</span>
        <span class="min-w-0 flex-1 truncate">{{ s.label }}</span>
      </button>
    </nav>

    <!-- Footer: invite client (owner only) -->
    <div v-if="isOwner" class="shrink-0 border-t rule-on-dark px-1.5 py-2">
      <button
        type="button"
        class="flex w-full items-center justify-center gap-1 rounded-md border border-white/15 px-3 py-1.5 text-xs font-medium text-[color:var(--color-ink-on-dark)] transition hover:border-[color:var(--color-brand)] hover:bg-[color:var(--color-surface)]/5 hover:text-white"
        @click="emit('open-invitations')"
      >
        + Invite client
      </button>
    </div>
  </aside>
</template>
