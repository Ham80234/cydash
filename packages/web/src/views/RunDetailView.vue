<script setup lang="ts">
import { computed, inject, ref, watch, type Ref } from 'vue';
import { useRoute, RouterLink } from 'vue-router';
import {
  ArrowLeft,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  StopCircle,
  Video,
} from 'lucide-vue-next';
import { api } from '../api';
import type { Artifact, RunSummary, SpecExecution, TestResult, Worker } from '../types';
import { formatBytes, formatDuration, formatRelativeTime, shortSha, shortSpec } from '../format';
import StatusBadge from '../components/StatusBadge.vue';
import RunTimeline from '../components/RunTimeline.vue';
import ArtifactLightbox from '../components/ArtifactLightbox.vue';

const route = useRoute();
const ctx = inject<{
  refreshTick: Ref<number>;
  showToast: (msg: string) => void;
}>('cydash')!;

const run = ref<RunSummary | null>(null);
const workers = ref<Worker[]>([]);
const specs = ref<SpecExecution[]>([]);
const tests = ref<TestResult[]>([]);
const artifacts = ref<Artifact[]>([]);
const balance = ref({ balanceScore: 100, makespanMs: 0, cumulativeMs: 0, speedup: 1, workerCount: 0 });
const tab = ref<'specs' | 'tests' | 'artifacts' | 'workers'>('specs');
const specFilter = ref('all');
const selectedArtifact = ref<Artifact | null>(null);
const busy = ref(false);
const loading = ref(true);

const runId = computed(() => String(route.params.id));

async function load() {
  try {
    const res = await api.getRunDetail(runId.value);
    run.value = res.run;
    workers.value = res.workers;
    specs.value = res.specs;
    tests.value = res.tests;
    artifacts.value = res.artifacts;
    balance.value = res.balance;
  } finally {
    loading.value = false;
  }
}

watch([runId, ctx.refreshTick], load, { immediate: true });

const filteredSpecs = computed(() => {
  if (specFilter.value === 'all') return specs.value;
  return specs.value.filter((s) => s.status === specFilter.value);
});

const failedOrFlakyTests = computed(() => tests.value.filter((t) => t.status === 'failed' || t.status === 'flaky'));

function artifactsForSpec(specId: string) {
  return artifacts.value.filter((a) => a.spec_execution_id === specId);
}

function onSelectTimelineSpec(spec: SpecExecution) {
  const shot = artifactsForSpec(spec.id)[0];
  if (shot) {
    selectedArtifact.value = shot;
  } else {
    tab.value = 'specs';
    specFilter.value = 'all';
  }
}

async function handleRetry() {
  if (!run.value) return;
  busy.value = true;
  try {
    const res = await api.retryFailed(run.value.id);
    ctx.showToast(`Re-queued ${res.requeued} failed spec${res.requeued === 1 ? '' : 's'} for parallel runners.`);
    await load();
  } catch (err) {
    ctx.showToast((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function handleCancel() {
  if (!run.value) return;
  busy.value = true;
  try {
    await api.cancelRun(run.value.id);
    ctx.showToast('Run cancelled.');
    await load();
  } finally {
    busy.value = false;
  }
}

async function handleSyncGitLab() {
  if (!run.value) return;
  busy.value = true;
  try {
    const res = await api.syncGitLab(run.value.id);
    if (res.errors.length > 0) {
      ctx.showToast(`GitLab sync issue: ${res.errors[0]}`);
    } else if (!res.commitStatusSent && !res.mrCommentSent) {
      ctx.showToast('Add a GitLab token & project ID in Settings to sync statuses.');
    } else {
      ctx.showToast('Synced commit status / MR report to GitLab.');
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div>
    <div style="margin-bottom: 12px">
      <RouterLink to="/runs" class="btn btn-sm btn-ghost">
        <ArrowLeft :size="14" /> Back to runs
      </RouterLink>
    </div>

    <div v-if="loading && !run" class="panel empty-state">Loading run details...</div>

    <template v-else-if="run">
      <header class="page-header">
        <div>
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
            <h1 class="page-title">{{ run.branch }}</h1>
            <StatusBadge :status="run.status" />
            <span class="badge badge-neutral mono">#{{ run.pipeline_id || run.ci_build_id }}</span>
          </div>
          <p class="page-subtitle">
            {{ run.commit_message || 'No commit message' }} ·
            <span class="mono">{{ shortSha(run.commit_sha) }}</span> ·
            {{ run.commit_author || 'CI Runner' }} · {{ run.group_name }} ({{ run.browser }})
          </p>
        </div>

        <div class="header-actions">
          <a v-if="run.pipeline_url" :href="run.pipeline_url" target="_blank" class="btn btn-sm">
            <ExternalLink :size="13" /> GitLab Pipeline
          </a>
          <a v-if="run.merge_request_url" :href="run.merge_request_url" target="_blank" class="btn btn-sm">
            <ExternalLink :size="13" /> MR !{{ run.merge_request_iid }}
          </a>
          <button type="button" class="btn btn-sm" :disabled="busy" @click="handleSyncGitLab">
            <RefreshCw :size="13" /> Sync GitLab
          </button>
          <button v-if="run.failed_specs > 0" type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="handleRetry">
            <RotateCcw :size="13" /> Retry failed ({{ run.failed_specs }})
          </button>
          <button v-if="run.status === 'running'" type="button" class="btn btn-sm btn-danger" :disabled="busy" @click="handleCancel">
            <StopCircle :size="13" /> Cancel run
          </button>
        </div>
      </header>

      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Wall duration</div>
          <div class="kpi-value">{{ formatDuration(run.duration_ms) }}</div>
          <div class="kpi-meta">{{ formatDuration(run.cumulative_spec_ms) }} cumulative spec time</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Specs</div>
          <div class="kpi-value">{{ run.completed_specs }}/{{ run.total_specs }}</div>
          <div class="kpi-meta">
            {{ run.passed_specs }} passed · {{ run.flaky_specs }} flaky · {{ run.failed_specs }} failed
          </div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Tests</div>
          <div class="kpi-value">{{ run.passed_tests }}/{{ run.total_tests }}</div>
          <div class="kpi-meta">{{ run.flaky_tests }} flaky · {{ run.failed_tests }} failed</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Parallel efficiency</div>
          <div class="kpi-value">{{ balance.balanceScore }}%</div>
          <div class="kpi-meta">{{ balance.speedup }}x speedup across {{ workers.length }} nodes</div>
        </div>
      </section>

      <div style="margin-bottom: 20px">
        <RunTimeline
          :workers="workers"
          :specs="specs"
          :run-started-at="run.started_at"
          :run-finished-at="run.finished_at"
          :balance-score="balance.balanceScore"
          :speedup="balance.speedup"
          @select-spec="onSelectTimelineSpec"
        />
      </div>

      <div class="tabs">
        <button type="button" class="tab-btn" :class="{ active: tab === 'specs' }" @click="tab = 'specs'">
          Specs <span class="tab-count">{{ specs.length }}</span>
        </button>
        <button type="button" class="tab-btn" :class="{ active: tab === 'tests' }" @click="tab = 'tests'">
          Tests &amp; Errors <span class="tab-count">{{ failedOrFlakyTests.length || tests.length }}</span>
        </button>
        <button type="button" class="tab-btn" :class="{ active: tab === 'artifacts' }" @click="tab = 'artifacts'">
          Artifacts <span class="tab-count">{{ artifacts.length }}</span>
        </button>
        <button type="button" class="tab-btn" :class="{ active: tab === 'workers' }" @click="tab = 'workers'">
          Workers <span class="tab-count">{{ workers.length }}</span>
        </button>
      </div>

      <!-- Specs Tab -->
      <div v-if="tab === 'specs'" class="panel">
        <div class="panel-header">
          <div class="chip-row">
            <button
              v-for="opt in ['all', 'failed', 'flaky', 'passed', 'claimed', 'pending']"
              :key="opt"
              type="button"
              class="chip"
              :class="{ active: specFilter === opt }"
              @click="specFilter = opt"
            >
              {{ opt }}
            </button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Spec file</th>
                <th>Worker node</th>
                <th>Actual</th>
                <th>Est (LPT)</th>
                <th>Attempts</th>
                <th>Artifacts</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="spec in filteredSpecs" :key="spec.id">
                <td><StatusBadge :status="spec.status" /></td>
                <td>
                  <div class="mono" style="font-size: 12.5px; font-weight: 500">{{ shortSpec(spec.spec_path) }}</div>
                  <div v-if="spec.error_summary" class="error-preview mono">{{ spec.error_summary }}</div>
                </td>
                <td class="mono" style="font-size: 12px; color: var(--text-secondary)">{{ spec.worker_name || 'Queued' }}</td>
                <td class="mono tabular">{{ formatDuration(spec.actual_duration_ms) }}</td>
                <td class="mono tabular" style="color: var(--text-muted)">{{ formatDuration(spec.estimated_duration_ms) }}</td>
                <td class="tabular">{{ spec.claim_attempt || '—' }}</td>
                <td>
                  <div style="display: flex; gap: 6px; flex-wrap: wrap">
                    <button
                      v-for="art in artifactsForSpec(spec.id)"
                      :key="art.id"
                      type="button"
                      class="btn btn-sm"
                      @click="selectedArtifact = art"
                    >
                      <ImageIcon v-if="art.kind === 'screenshot'" :size="12" />
                      <Video v-else-if="art.kind === 'video'" :size="12" />
                      <span>{{ art.kind }}</span>
                    </button>
                    <span v-if="artifactsForSpec(spec.id).length === 0" style="color: var(--text-muted)">—</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Tests Tab -->
      <div v-else-if="tab === 'tests'" class="panel">
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Test title</th>
                <th>Spec</th>
                <th>Attempts</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="tests.length === 0">
                <td colspan="5" class="empty-state">No individual test results recorded for this run.</td>
              </tr>
              <tr v-for="t in tests" :key="t.id">
                <td><StatusBadge :status="t.status" /></td>
                <td>
                  <div style="font-weight: 500">{{ t.title }}</div>
                  <pre v-if="t.error_message" class="stack-box mono">{{ t.error_stack || t.error_message }}</pre>
                </td>
                <td class="mono" style="font-size: 12px; color: var(--text-secondary)">{{ shortSpec(t.spec_path) }}</td>
                <td class="tabular">{{ t.attempts }}</td>
                <td class="mono tabular">{{ formatDuration(t.duration_ms) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Artifacts Tab -->
      <div v-else-if="tab === 'artifacts'" class="panel panel-body">
        <div v-if="artifacts.length === 0" class="empty-state">
          No screenshots or videos uploaded for this run yet.
        </div>
        <div v-else class="artifact-grid">
          <div v-for="art in artifacts" :key="art.id" class="artifact-card" @click="selectedArtifact = art">
            <div class="artifact-thumb">
              <img v-if="art.kind === 'screenshot'" :src="`/api/artifacts/${art.id}/raw`" :alt="art.file_name" />
              <div v-else class="video-placeholder">
                <Video :size="28" />
                <span>Click to play {{ art.kind }}</span>
              </div>
            </div>
            <div class="artifact-info">
              <div class="mono artifact-name">{{ art.file_name }}</div>
              <div class="artifact-meta">{{ art.kind }} · {{ formatBytes(art.size_bytes) }} · {{ art.storage_driver }}</div>
            </div>
          </div>
        </div>
      </div>

      <!-- Workers Tab -->
      <div v-else-if="tab === 'workers'" class="panel">
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Worker node</th>
                <th>Runner host</th>
                <th>Specs done</th>
                <th>Last heartbeat</th>
                <th>GitLab job</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="w in workers" :key="w.id">
                <td><StatusBadge :status="w.status" /></td>
                <td class="mono" style="font-weight: 600">{{ w.worker_name }}</td>
                <td class="mono" style="font-size: 12px; color: var(--text-secondary)">{{ w.runner_host || '—' }}</td>
                <td class="tabular">{{ w.specs_completed }}</td>
                <td style="color: var(--text-muted)">{{ formatRelativeTime(w.last_heartbeat_at) }}</td>
                <td>
                  <a v-if="w.gitlab_job_url" :href="w.gitlab_job_url" target="_blank" class="btn btn-sm">
                    <ExternalLink :size="12" /> #{{ w.gitlab_job_id }}
                  </a>
                  <span v-else class="mono">{{ w.gitlab_job_id || '—' }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <ArtifactLightbox :artifact="selectedArtifact" @close="selectedArtifact = null" />
    </template>
  </div>
</template>

<style scoped>
.error-preview {
  font-size: 11.5px;
  color: var(--fail);
  margin-top: 3px;
  max-width: 480px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stack-box {
  margin: 6px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--fail-soft);
  border: 1px solid var(--fail-border);
  color: var(--fail);
  font-size: 11px;
  line-height: 1.45;
  overflow-x: auto;
  max-width: 600px;
  white-space: pre-wrap;
}
.artifact-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 14px;
}
.artifact-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
  cursor: pointer;
  background: var(--surface-subtle);
  transition: border-color 0.14s ease, transform 0.12s ease;
}
.artifact-card:hover {
  border-color: var(--accent);
  transform: translateY(-1px);
}
.artifact-thumb {
  height: 150px;
  background: #0e1116;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.artifact-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.video-placeholder {
  color: #e5e7eb;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.artifact-info {
  padding: 10px 12px;
}
.artifact-name {
  font-size: 12px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.artifact-meta {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}
</style>
