<script setup lang="ts">
// Temporary landing page for Phase 1 verification.
// Replaced by DashboardView in §3.6 of CODING_PLAN.md.
import { useAuth } from '@/composables/useAuth'

const { user, signOut } = useAuth()
</script>

<template>
  <main class="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
    <h1 class="text-3xl font-bold text-ink">AI Scope Builder</h1>
    <p class="text-sm text-muted">Vue 3 · TypeScript · Vite · Tailwind v4 · Pinia · Supabase</p>

    <div v-if="user" class="mt-2 rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
      <p class="text-sm text-muted">Signed in as</p>
      <p class="mt-1 font-medium text-ink">{{ user.email }}</p>
      <button
        type="button"
        class="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm text-muted transition hover:bg-slate-50"
        @click="signOut"
      >
        Sign out
      </button>
    </div>

    <span
      class="inline-flex items-center gap-2 rounded-full bg-brand/10 px-3 py-1 text-sm text-brand"
    >
      <span class="size-2 rounded-full bg-brand" />
      Auth wired · Dashboard next
    </span>
  </main>
</template>
