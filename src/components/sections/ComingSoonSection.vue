<script setup lang="ts">
defineProps<{
  title: string
  description: string
  emoji: string
}>()
</script>

<template>
  <div class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
    <span aria-hidden="true" class="text-5xl">{{ emoji }}</span>
    <h2 class="text-xl font-semibold text-ink">{{ title }}</h2>
    <p class="max-w-md text-sm text-muted">{{ description }}</p>
    <span class="mt-2 rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800">
      Coming soon
    </span>
  </div>
</template>
