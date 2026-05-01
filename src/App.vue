<script setup lang="ts">
import { RouterView } from 'vue-router'
import ErrorBoundary from '@/components/ErrorBoundary.vue'
</script>

<template>
  <!-- Top-level error boundary so a render/lifecycle bug in any
       section renders a fallback UI instead of blanking the
       entire app. See ErrorBoundary.vue for the recovery flow. -->
  <ErrorBoundary>
    <RouterView />
  </ErrorBoundary>
</template>
