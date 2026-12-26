<script setup lang="ts">
import { inject, ref, watch, type Ref } from 'vue';
import { api } from '../api';
import type { FlakyTestItem } from '../types';
import { formatDuration, formatRelativeTime, shortSpec } from '../format';

const ctx = inject<{
  selectedProjectId: Ref<string>;
  refreshTick: Ref<number>;
}>('cydash')!;

const days = ref(30);
const flakyTests = ref<FlakyTestItem[]>([]);
const expandedKey = ref<string | null>(null);
const loading = ref(true);

async function load() {
  try {
    const res = await api.getFlaky(ctx.selectedProjectId.value || undefined, days.value);
    flakyTests.value = res.flakyTests;
  } finally {
    loading.value = false;
  }
}

watch([ctx.selectedProjectId, days, ctx.refreshTick], load, { immediate: true });

function toggle(key: string) {
  expandedKey.value = expandedKey.value === key ? null : key;
}
</script>

<template>
  <div>
    <header class="page-header">
      <div>
        <h1 class="page-title">Flaky Tests &amp; Retry Analytics</h1>
        <p class="page-subtitle">Tests that required retries or toggled between pass and fail across recent runs.</p>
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
              <th>Test &amp; Spec</th>
              <th>Flaky score</th>
              <th>Flaky / Fail / Pass</th>
              <th>Retries</th>
              <th>Avg time</th>
              <th>Last 12 executions</th>
              <th>Last seen</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading && flakyTests.length === 0">
              <td colspan="7" class="empty-state">Analyzing test retry histories...</td>
            </tr>
            <tr v-else-if="flakyTests.length === 0">
              <td colspan="7" class="empty-state">Clean suite — no flaky tests found in the last {{ days }} days.</td>
            </tr>
            <template v-for="item in flakyTests" :key="item.projectId + item.specPath + item.fullTitle">
              <tr class="clickable" @click="toggle(item.projectId + item.specPath + item.fullTitle)">
                <td>
                  <div style="font-weight: 600">{{ item.title }}</div>
                  <div class="mono" style="font-size: 11.5px; color: var(--text-muted)">
                    {{ shortSpec(item.specPath) }} · {{ item.projectName }}
                  </div>
                </td>
                <td>
                  <div style="display: flex; align-items: center; gap: 8px; min-width: 110px">
                    <div class="score-track">
                      <div class="score-fill" :style="{ width: item.flakyScore + '%' }" />
                    </div>
                    <span class="mono tabular" style="font-size: 12px; font-weight: 600">{{ item.flakyScore }}%</span>
                  </div>
                </td>
                <td class="mono tabular">
                  <span style="color: var(--flaky); font-weight: 600">{{ item.flakyCount }}</span> /
                  <span style="color: var(--fail)">{{ item.failCount }}</span> /
                  <span style="color: var(--pass)">{{ item.passCount }}</span>
                </td>
                <td class="mono tabular">{{ item.totalRetries }}</td>
                <td class="mono tabular">{{ formatDuration(item.avgDurationMs) }}</td>
                <td>
                  <div class="dot-strip">
                    <span
                      v-for="(h, idx) in item.recentHistory"
                      :key="idx"
                      class="hist-dot"
                      :class="`h-${h.status}`"
                      :title="`${h.status} · ${h.retries} retries · ${formatDuration(h.durationMs)}`"
                    />
                  </div>
                </td>
                <td style="color: var(--text-muted)">{{ formatRelativeTime(item.lastSeenAt) }}</td>
              </tr>
              <tr v-if="expandedKey === item.projectId + item.specPath + item.fullTitle">
                <td colspan="7" style="background: var(--surface-subtle)">
                  <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 6px">
                    <strong>Latest failure / retry error</strong>
                  </div>
                  <pre class="mono err-box">{{ item.latestError || 'No error message captured.' }}</pre>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.score-track {
  flex: 1;
  height: 7px;
  border-radius: 999px;
  background: var(--muted-soft);
  overflow: hidden;
}
.score-fill {
  height: 100%;
  background: var(--flaky);
  border-radius: 999px;
}
.dot-strip {
  display: inline-flex;
  gap: 4px;
}
.hist-dot {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: var(--muted-border);
}
.h-passed { background: var(--pass); }
.h-flaky { background: var(--flaky); }
.h-failed { background: var(--fail); }
.err-box {
  margin: 0;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 11.5px;
  color: var(--fail);
  overflow-x: auto;
  white-space: pre-wrap;
}
</style>
