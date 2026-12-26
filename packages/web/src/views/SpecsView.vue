<script setup lang="ts">
import { computed, inject, ref, watch, type Ref } from 'vue';
import { api } from '../api';
import type { SpecAnalyticsItem } from '../types';
import { formatDuration, formatRelativeTime, shortSpec } from '../format';

const ctx = inject<{
  selectedProjectId: Ref<string>;
  refreshTick: Ref<number>;
}>('cydash')!;

const specs = ref<SpecAnalyticsItem[]>([]);
const days = ref(30);
const loading = ref(true);

async function load() {
  try {
    const res = await api.getSpecs(ctx.selectedProjectId.value || undefined, days.value);
    specs.value = res.specs;
  } finally {
    loading.value = false;
  }
}

watch([ctx.selectedProjectId, days, ctx.refreshTick], load, { immediate: true });

const maxSpecDuration = computed(() => Math.max(...specs.value.map((s) => s.avgDurationMs), 1000));

function barHeight(ms: number, maxInSpec: number): number {
  return Math.max(14, Math.round((ms / Math.max(1, maxInSpec)) * 100));
}
</script>

<template>
  <div>
    <header class="page-header">
      <div>
        <h1 class="page-title">Spec Timing History</h1>
        <p class="page-subtitle">
          Recency-weighted durations used by CyDash's Longest Processing Time (LPT) scheduler to balance parallel GitLab jobs.
        </p>
      </div>
      <div class="chip-row">
        <button v-for="d in [7, 14, 30, 90]" :key="d" type="button" class="chip" :class="{ active: days === d }" @click="days = d">
          {{ d }}d
        </button>
      </div>
    </header>

    <div class="panel">
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Priority</th>
              <th>Spec path</th>
              <th>Avg duration</th>
              <th>LPT estimate</th>
              <th>Min / Max</th>
              <th>Pass rate</th>
              <th>Runs</th>
              <th>Duration sparkline</th>
              <th>Last run</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading && specs.length === 0">
              <td colspan="9" class="empty-state">Loading spec timing history...</td>
            </tr>
            <tr v-else-if="specs.length === 0">
              <td colspan="9" class="empty-state">No spec executions recorded yet.</td>
            </tr>
            <tr v-for="(spec, idx) in specs" :key="spec.projectId + spec.specPath">
              <td class="mono tabular" style="color: var(--text-muted); font-weight: 600">#{{ idx + 1 }}</td>
              <td>
                <div class="mono" style="font-size: 12px; font-weight: 500">{{ shortSpec(spec.specPath) }}</div>
                <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px">{{ spec.projectName }}</div>
                <div class="weight-bar">
                  <div class="weight-fill" :style="{ width: Math.round((spec.avgDurationMs / maxSpecDuration) * 100) + '%' }" />
                </div>
              </td>
              <td class="mono tabular" style="font-weight: 600; white-space: nowrap">{{ formatDuration(spec.avgDurationMs) }}</td>
              <td class="mono tabular" style="color: var(--accent-text); white-space: nowrap">{{ formatDuration(spec.estimatedDurationMs) }}</td>
              <td class="mono tabular" style="color: var(--text-muted); font-size: 11.5px; white-space: nowrap">
                {{ formatDuration(spec.minDurationMs) }} / {{ formatDuration(spec.maxDurationMs) }}
              </td>
              <td class="mono tabular" style="white-space: nowrap">
                <span :style="{ color: spec.passRate < 90 ? 'var(--fail)' : spec.flakyRate > 10 ? 'var(--flaky)' : 'var(--pass)', fontWeight: 600 }">
                  {{ spec.passRate }}%
                </span>
              </td>
              <td class="tabular" style="white-space: nowrap">{{ spec.runCount }}</td>
              <td>
                <div class="sparkline">
                  <span
                    v-for="(h, i) in spec.history"
                    :key="i"
                    class="spark-bar"
                    :class="`sb-${h.status}`"
                    :style="{ height: barHeight(h.durationMs, spec.maxDurationMs) + '%' }"
                    :title="`${h.status} · ${formatDuration(h.durationMs)}`"
                  />
                </div>
              </td>
              <td style="color: var(--text-muted); white-space: nowrap">{{ formatRelativeTime(spec.lastFinishedAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.weight-bar {
  margin-top: 5px;
  height: 4px;
  width: 140px;
  max-width: 100%;
  border-radius: 999px;
  background: var(--muted-soft);
  overflow: hidden;
}
.weight-fill {
  height: 100%;
  background: var(--accent);
}
.sparkline {
  display: inline-flex;
  align-items: flex-end;
  gap: 3px;
  height: 24px;
}
.spark-bar {
  width: 6px;
  border-radius: 2px 2px 0 0;
  background: var(--pass);
}
.sb-flaky { background: var(--flaky); }
.sb-failed { background: var(--fail); }
</style>
