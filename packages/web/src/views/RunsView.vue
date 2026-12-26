<script setup lang="ts">
import { inject, ref, watch, type Ref } from 'vue';
import { useRouter } from 'vue-router';
import { Search } from 'lucide-vue-next';
import { api } from '../api';
import type { RunSummary } from '../types';
import { formatDuration, formatRelativeTime, shortSha } from '../format';
import StatusBadge from '../components/StatusBadge.vue';

const router = useRouter();
const ctx = inject<{
  selectedProjectId: Ref<string>;
  refreshTick: Ref<number>;
}>('cydash')!;

const runs = ref<RunSummary[]>([]);
const branches = ref<string[]>([]);
const total = ref(0);
const status = ref('all');
const branch = ref('');
const search = ref('');
const loading = ref(true);

async function load() {
  try {
    const res = await api.getRuns({
      projectId: ctx.selectedProjectId.value || undefined,
      status: status.value,
      branch: branch.value || undefined,
      search: search.value || undefined,
      limit: 50,
    });
    runs.value = res.runs;
    total.value = res.total;
    branches.value = res.branches;
  } finally {
    loading.value = false;
  }
}

watch([ctx.selectedProjectId, status, branch, ctx.refreshTick], load, { immediate: true });

let searchDebounce: ReturnType<typeof setTimeout> | null = null;
watch(search, () => {
  if (searchDebounce) clearTimeout(searchDebounce);
  searchDebounce = setTimeout(load, 220);
});

function speedup(run: RunSummary): string {
  if (!run.duration_ms || !run.cumulative_spec_ms) return '—';
  return `${(run.cumulative_spec_ms / run.duration_ms).toFixed(1)}x`;
}

function pct(part: number, totalSpecs: number): number {
  return totalSpecs > 0 ? Math.round((part / totalSpecs) * 100) : 0;
}
</script>

<template>
  <div>
    <header class="page-header">
      <div>
        <h1 class="page-title">Pipeline Runs</h1>
        <p class="page-subtitle">{{ total }} orchestrated Cypress runs recorded across GitLab CI.</p>
      </div>
    </header>

    <div class="panel" style="margin-bottom: 16px">
      <div class="panel-body filters-bar">
        <div class="chip-row">
          <button
            v-for="opt in ['all', 'running', 'passed', 'failed', 'cancelled']"
            :key="opt"
            type="button"
            class="chip"
            :class="{ active: status === opt }"
            @click="status = opt"
          >
            {{ opt }}
          </button>
        </div>

        <div class="filters-right">
          <select v-model="branch" class="select" style="width: 190px">
            <option value="">All branches</option>
            <option v-for="b in branches" :key="b" :value="b">{{ b }}</option>
          </select>
          <div class="search-wrap">
            <Search :size="14" class="search-icon" />
            <input v-model="search" class="input search-input" placeholder="Search SHA, pipeline, message..." />
          </div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Branch &amp; Pipeline</th>
              <th>Commit</th>
              <th>Spec Progress</th>
              <th>Tests (P/F/Flk)</th>
              <th>Parallel</th>
              <th>Duration</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading && runs.length === 0">
              <td colspan="8" class="empty-state">Loading runs...</td>
            </tr>
            <tr v-else-if="runs.length === 0">
              <td colspan="8" class="empty-state">No runs match the current filters.</td>
            </tr>
            <tr v-for="run in runs" :key="run.id" class="clickable" @click="router.push(`/runs/${run.id}`)">
              <td><StatusBadge :status="run.status" /></td>
              <td>
                <div style="font-weight: 600">
                  {{ run.branch }}
                  <span v-if="run.merge_request_iid" class="mono" style="font-size: 11px; color: var(--run); margin-left: 4px">
                    !{{ run.merge_request_iid }}
                  </span>
                </div>
                <div class="mono" style="font-size: 11.5px; color: var(--text-muted)">
                  {{ run.project_name }} · #{{ run.pipeline_id || run.ci_build_id }}
                </div>
              </td>
              <td>
                <div style="max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  {{ run.commit_message || '—' }}
                </div>
                <div class="mono" style="font-size: 11px; color: var(--text-muted)">
                  {{ shortSha(run.commit_sha) }} · {{ run.commit_author || 'CI' }}
                </div>
              </td>
              <td style="min-width: 105px">
                <div class="seg-bar" style="min-width: 80px">
                  <div class="seg-pass" :style="{ width: pct(run.passed_specs, run.total_specs) + '%' }" />
                  <div class="seg-flaky" :style="{ width: pct(run.flaky_specs, run.total_specs) + '%' }" />
                  <div class="seg-fail" :style="{ width: pct(run.failed_specs, run.total_specs) + '%' }" />
                  <div v-if="run.status === 'running'" class="seg-run" :style="{ width: pct(run.total_specs - run.completed_specs, run.total_specs) + '%' }" />
                </div>
                <div class="mono tabular" style="font-size: 11px; color: var(--text-muted); margin-top: 3px">
                  {{ run.completed_specs }}/{{ run.total_specs }} specs
                </div>
              </td>
              <td class="mono tabular">
                <span style="color: var(--pass)">{{ run.passed_tests }}</span> /
                <span :style="{ color: run.failed_tests ? 'var(--fail)' : 'var(--text-muted)' }">{{ run.failed_tests }}</span> /
                <span :style="{ color: run.flaky_tests ? 'var(--flaky)' : 'var(--text-muted)' }">{{ run.flaky_tests }}</span>
              </td>
              <td class="mono tabular">
                {{ run.parallel_total }}x
                <span style="font-size: 11px; color: var(--accent-text); margin-left: 3px">{{ speedup(run) }}</span>
              </td>
              <td class="mono tabular">{{ formatDuration(run.duration_ms) }}</td>
              <td style="color: var(--text-muted)">{{ formatRelativeTime(run.created_at) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.filters-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.filters-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.search-wrap {
  position: relative;
  width: 260px;
}
.search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-muted);
}
.search-input {
  padding-left: 30px;
}
@media (max-width: 640px) {
  .search-wrap {
    width: 100%;
  }
}
</style>
