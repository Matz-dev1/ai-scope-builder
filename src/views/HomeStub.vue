<script setup lang="ts">
// Temporary landing page for Phase 0 / scaffold verification.
// Replaced by LoginView + DashboardView in Phase 1.
</script>

<template>
  <main class="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
    <h1 class="text-3xl font-bold text-ink">AI Scope Builder</h1>
    <p class="max-w-md text-muted">
      Scaffold ready. Phase 1 (Foundation) starts next — auth, workspaces, dashboard.
    </p>
    <p class="text-sm text-muted">Vue 3 · TypeScript · Vite · Tailwind v4 · Pinia · Vue Router</p>
    <span
      class="inline-flex items-center gap-2 rounded-full bg-brand/10 px-3 py-1 text-sm text-brand"
    >
      <span class="size-2 rounded-full bg-brand" />
      Scaffold OK
    </span>
  </main>
</template>
