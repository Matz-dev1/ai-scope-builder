<script setup lang="ts">
import { RouterView } from 'vue-router'
import ErrorBoundary from '@/components/ErrorBoundary.vue'
import ConfirmModal from '@/components/ui/ConfirmModal.vue'
</script>

<template>
  <!-- Top-level error boundary so a render/lifecycle bug in any
       section renders a fallback UI instead of blanking the
       entire app. See ErrorBoundary.vue for the recovery flow. -->
  <ErrorBoundary>
    <RouterView />
  </ErrorBoundary>
  <!-- Global confirm-modal host. Mounted once at the app root so
       the imperative useConfirm() composable can route its
       prompts here regardless of which view is active. Renders
       nothing until something calls confirm(). -->
  <ConfirmModal />
</template>
