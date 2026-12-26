<script setup lang="ts">
import type { Artifact } from '../types';
import { formatBytes } from '../format';

defineProps<{
  artifact: Artifact | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();
</script>

<template>
  <Teleport to="body">
    <div v-if="artifact" class="lightbox-backdrop" @click.self="emit('close')">
      <div class="lightbox-panel">
        <div class="lightbox-header">
          <div>
            <div class="mono lightbox-title">{{ artifact.file_name }}</div>
            <div class="lightbox-meta">
              {{ artifact.spec_path || 'Run artifact' }} · {{ formatBytes(artifact.size_bytes) }} · {{ artifact.storage_driver }}
            </div>
          </div>
          <div class="header-actions">
            <a :href="`/api/artifacts/${artifact.id}/raw`" target="_blank" class="btn btn-sm">Open raw</a>
            <button type="button" class="btn btn-sm" @click="emit('close')">Close</button>
          </div>
        </div>
        <div class="lightbox-body">
          <img
            v-if="artifact.kind === 'screenshot'"
            :src="`/api/artifacts/${artifact.id}/raw`"
            :alt="artifact.file_name"
            class="lightbox-media"
          />
          <video
            v-else-if="artifact.kind === 'video'"
            :src="`/api/artifacts/${artifact.id}/raw`"
            controls
            autoplay
            class="lightbox-media"
          />
          <div v-else class="empty-state">
            <a :href="`/api/artifacts/${artifact.id}/raw`" target="_blank" class="btn btn-primary">Download file</a>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.lightbox-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(10, 14, 20, 0.78);
  display: grid;
  place-items: center;
  z-index: 300;
  padding: 20px;
}
.lightbox-panel {
  width: min(1100px, 100%);
  max-height: 92vh;
  background: var(--surface);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-lg);
}
.lightbox-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  gap: 12px;
}
.lightbox-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.lightbox-meta {
  font-size: 11.5px;
  color: var(--text-muted);
}
.lightbox-body {
  background: #0b0e13;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: auto;
  padding: 12px;
}
.lightbox-media {
  max-width: 100%;
  max-height: 76vh;
  border-radius: 6px;
}
</style>
