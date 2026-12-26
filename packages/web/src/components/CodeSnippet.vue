<script setup lang="ts">
import { ref } from 'vue';
import { Check, Copy } from 'lucide-vue-next';

const props = defineProps<{
  code: string;
  label?: string;
}>();

const copied = ref(false);

async function copy() {
  try {
    await navigator.clipboard.writeText(props.code);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1600);
  } catch {
    // ignore clipboard errors in headless environments
  }
}
</script>

<template>
  <div class="snippet">
    <div class="snippet-header">
      <span class="mono snippet-label">{{ label || 'snippet' }}</span>
      <button type="button" class="btn btn-sm btn-ghost" @click="copy">
        <Check v-if="copied" :size="14" />
        <Copy v-else :size="14" />
        <span>{{ copied ? 'Copied' : 'Copy' }}</span>
      </button>
    </div>
    <pre class="snippet-code mono"><code>{{ code }}</code></pre>
  </div>
</template>

<style scoped>
.snippet {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--surface-subtle);
}
.snippet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px 6px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.snippet-label {
  font-size: 11.5px;
  color: var(--text-muted);
  font-weight: 500;
}
.snippet-code {
  margin: 0;
  padding: 12px 14px;
  font-size: 12px;
  line-height: 1.55;
  overflow-x: auto;
  color: var(--text);
}
</style>
