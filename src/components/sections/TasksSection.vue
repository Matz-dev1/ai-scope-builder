<script setup lang="ts">
import TaskList from '@/components/tasks/TaskList.vue'

defineProps<{ workspaceId: string; readOnly: boolean }>()
defineEmits<{ 'open-task': [id: string] }>()
</script>

<template>
  <TaskList
    :key="workspaceId"
    :workspace-id="workspaceId"
    :read-only="readOnly"
    @open="(id) => $emit('open-task', id)"
  />
</template>
