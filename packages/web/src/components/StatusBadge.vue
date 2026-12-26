<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  status: string;
  label?: string;
}>();

const badgeClass = computed(() => {
  switch (props.status) {
    case 'passed':
    case 'success':
    case 'finished':
    case 'processed':
      return 'badge-passed';
    case 'failed':
    case 'error':
      return 'badge-failed';
    case 'flaky':
    case 'stale':
      return 'badge-flaky';
    case 'running':
    case 'claimed':
    case 'active':
      return 'badge-running';
    default:
      return 'badge-neutral';
  }
});

const text = computed(() => props.label || props.status.replace(/_/g, ' '));
</script>

<template>
  <span class="badge" :class="badgeClass">
    <span class="badge-dot" />
    <span>{{ text }}</span>
  </span>
</template>
