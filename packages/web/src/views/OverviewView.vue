<script setup lang="ts">
import { inject, ref, watch, type Ref } from 'vue';
import { useRouter } from 'vue-router';
import { Activity, AlertTriangle, CheckCircle2, Clock, Zap } from 'lucide-vue-next';
import { api } from '../api';
import type { OverviewData } from '../types';
import { formatDuration, formatRelativeTime, shortSha, shortSpec } from '../format';
import StatusBadge from '../components/StatusBadge.vue';
import TrendChart from '../components/TrendChart.vue';

const router = useRouter();
const ctx = inject<{
  selectedProjectId: Ref<string>;
  refreshTick: Ref<number>;
}>('cydash')!;

const days = ref(14);
const data = ref<OverviewData | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);

async function load() {
  try {
    error.value = null;
    data.value = await api.getOverview(ctx.selectedProjectId.value || undefined, days.value);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

watch([ctx.selectedProjectId, days, ctx.refreshTick], load, { immediate: true });

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}
</script>

<template>
  <div>
    <header class="page-header">
      <div>
        <h1 class="page-title">Overview</h1>
        <p class="page-subtitle">Parallel Cypress orchestration health across GitLab CI pipelines.</p>
      </div>
      <div class="header-actions">
        <div class="chip-row">
          <button v-for="d in [7, 14, 30]" :key="d" type="button" class="chip" :class="{ active: days === d }" @click="days = d">
            {{ d }}d
          </button>
        </div>
      </div>
    </header>

    <div v-if="error" class="panel panel-body" style="color: var(--fail); margin-bottom: 16px">
      Failed to load analytics: {{ error }}
    </div>

    <div v-if="loading && !data" class="panel empty-state">Loading dashboard metrics...</div>

    <template v-else-if="data">
      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label"><span>Pass rate</span><CheckCircle2 :size="15" style="color: var(--pass)" /></div>
          <div class="kpi-value">{{ data.kpis.passRate }}%</div>
          <div class="kpi-meta">{{ data.kpis.passedRuns }} passed · {{ data.kpis.failedRuns }} failed</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>Avg wall time</span><Clock :size="15" style="color: var(--run)" /></div>
          <div class="kpi-value">{{ formatDuration(data.kpis.avgDurationMs) }}</div>
          <div class="kpi-meta">{{ data.kpis.totalRuns }} runs in last {{ days }}d</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>Parallel speedup</span><Zap :size="15" style="color: var(--accent)" /></div>
          <div class="kpi-value">{{ data.kpis.avgParallelSpeedup }}x</div>
          <div class="kpi-meta">Saved {{ formatDuration(data.kpis.timeSavedMs) }} CI time</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>Flaky rate</span><AlertTriangle :size="15" style="color: var(--flaky)" /></div>
          <div class="kpi-value">{{ data.kpis.flakyRate }}%</div>
          <div class="kpi-meta">{{ data.kpis.flakyTestsCount }} retried of {{ data.kpis.totalTests }} tests</div>
        </div>
      </section>

      <section class="grid-2-wide">
        <TrendChart :trends="data.trends" />

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Active Parallel Runs</h3>
            <Activity :size="15" style="color: var(--run)" />
          </div>
          <div class="panel-body">
            <div v-if="data.activeRuns.length === 0" class="empty-state" style="padding: 28px 12px">
              No active pipelines right now. Completed runs appear below.
            </div>
            <div v-else style="display: flex; flex-direction: column; gap: 12px">
              <div
                v-for="run in data.activeRuns"
                :key="run.id"
                class="active-run-card"
                @click="router.push(`/runs/${run.id}`)"
              >
                <div class="active-run-top">
                  <div>
                    <div class="active-run-title">
                      <span>{{ run.branch }}</span>
                      <span class="mono" style="color: var(--text-muted); font-size: 12px">#{{ run.pipeline_id || run.ci_build_id }}</span>
                    </div>
                    <div class="active-run-msg">{{ run.commit_message || shortSha(run.commit_sha) }}</div>
                  </div>
                  <StatusBadge status="running" :label="`${run.active_workers || run.parallel_total} nodes`" />
                </div>
                <div class="seg-bar" style="margin: 10px 0 6px">
                  <div class="seg-pass" :style="{ width: pct(run.passed_specs, run.total_specs) + '%' }" />
                  <div class="seg-flaky" :style="{ width: pct(run.flaky_specs, run.total_specs) + '%' }" />
                  <div class="seg-fail" :style="{ width: pct(run.failed_specs, run.total_specs) + '%' }" />
                  <div class="seg-run" :style="{ width: pct(Math.max(1, run.total_specs - run.completed_specs), run.total_specs) + '%' }" />
                </div>
                <div class="active-run-foot tabular">
                  <span>{{ run.completed_specs }}/{{ run.total_specs }} specs done</span>
                  <span>{{ formatRelativeTime(run.started_at) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="panel" style="margin-bottom: 20px">
        <div class="panel-header">
          <h3 class="panel-title">Top Flaky Tests</h3>
          <RouterLink to="/flaky" class="btn btn-sm btn-ghost">View all flaky →</RouterLink>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Test</th>
                <th>Spec</th>
                <th>Flaky score</th>
                <th>Retries</th>
                <th>Recent history</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="data.topFlakyTests.length === 0">
                <td colspan="5" class="empty-state">No flaky tests detected in this window.</td>
              </tr>
              <tr v-for="item in data.topFlakyTests" :key="item.fullTitle + item.specPath" class="clickable" @click="router.push('/flaky')">
                <td style="font-weight: 500">{{ item.title }}</td>
                <td class="mono" style="font-size: 12px; color: var(--text-secondary)">{{ shortSpec(item.specPath) }}</td>
                <td>
                  <span class="badge badge-flaky tabular">{{ item.flakyScore }}%</span>
                </td>
                <td class="tabular">{{ item.totalRetries }}</td>
                <td>
                  <div class="dot-strip">
                    <span
                      v-for="(h, i) in item.recentHistory"
                      :key="i"
                      class="hist-dot"
                      :class="`h-${h.status}`"
                      :title="`${h.status} (${formatDuration(h.durationMs)})`"
                    />
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h3 class="panel-title">Recent Pipeline Runs</h3>
          <RouterLink to="/runs" class="btn btn-sm btn-ghost">All runs →</RouterLink>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Pipeline / Branch</th>
                <th>Commit</th>
                <th>Specs</th>
                <th>Nodes</th>
                <th>Duration</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="run in data.recentRuns" :key="run.id" class="clickable" @click="router.push(`/runs/${run.id}`)">
                <td><StatusBadge :status="run.status" /></td>
                <td>
                  <div style="font-weight: 600">{{ run.branch }}</div>
                  <div class="mono" style="font-size: 11.5px; color: var(--text-muted)">
                    {{ run.project_name }} · #{{ run.pipeline_id || run.ci_build_id }}
                  </div>
                </td>
                <td>
                  <div style="max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                    {{ run.commit_message || 'No commit message' }}
                  </div>
                  <div class="mono" style="font-size: 11.5px; color: var(--text-muted)">
                    {{ shortSha(run.commit_sha) }} · {{ run.commit_author || 'CI' }}
                  </div>
                </td>
                <td class="tabular">
                  <span style="color: var(--pass); font-weight: 600">{{ run.passed_specs }}</span> /
                  <span :style="{ color: run.flaky_specs ? 'var(--flaky)' : 'var(--text-muted)' }">{{ run.flaky_specs }}</span> /
                  <span :style="{ color: run.failed_specs ? 'var(--fail)' : 'var(--text-muted)', fontWeight: run.failed_specs ? 600 : 400 }">{{ run.failed_specs }}</span>
                </td>
                <td class="mono tabular">{{ run.parallel_total }}x</td>
                <td class="mono tabular">{{ formatDuration(run.duration_ms) }}</td>
                <td style="color: var(--text-muted)">{{ formatRelativeTime(run.created_at) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.active-run-card {
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface-subtle);
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease;
}
.active-run-card:hover {
  border-color: var(--accent);
  background: var(--surface-hover);
}
.active-run-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.active-run-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}
.active-run-msg {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}
.active-run-foot {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--text-muted);
}
.dot-strip {
  display: inline-flex;
  gap: 4px;
  align-items: center;
}
.hist-dot {
  width: 9px;
  height: 9px;
  border-radius: 2px;
  background: var(--muted-border);
}
.h-passed { background: var(--pass); }
.h-flaky { background: var(--flaky); }
.h-failed { background: var(--fail); }
</style>
