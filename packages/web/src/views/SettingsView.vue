<script setup lang="ts">
import { computed, inject, ref, watch, type Ref } from 'vue';
import { KeyRound, Plus, Save } from 'lucide-vue-next';
import { api } from '../api';
import type { Project } from '../types';
import { formatRelativeTime } from '../format';
import CodeSnippet from '../components/CodeSnippet.vue';
import StatusBadge from '../components/StatusBadge.vue';

const ctx = inject<{
  projects: Ref<Project[]>;
  selectedProjectId: Ref<string>;
  loadProjects: () => Promise<void>;
  showToast: (msg: string) => void;
}>('cydash')!;

const systemInfo = ref<{
  storageDriver: string;
  s3Bucket: string | null;
  workerLeaseTimeoutSec: number;
  maxSpecRetries: number;
  gitlabConfigured: boolean;
  gitlabUrl: string;
  baseUrl: string;
} | null>(null);

const webhookEvents = ref<Array<{ id: string; event_type: string; status: string; summary: string; created_at: string }>>([]);

const editingId = ref<string>('');
const form = ref({
  name: '',
  defaultBranch: 'main',
  gitlabUrl: 'https://gitlab.com',
  gitlabProjectId: '',
  gitlabProjectPath: '',
  gitlabToken: '',
  gitlabWebhookSecret: '',
  postCommitStatus: true,
  postMrComment: true,
  maxRetries: 2,
});

const showCreate = ref(false);
const createForm = ref({
  name: '',
  gitlabProjectPath: '',
  gitlabProjectId: '',
});

const activeProject = computed(() => {
  if (editingId.value) return ctx.projects.value.find((p) => p.id === editingId.value) ?? null;
  if (ctx.selectedProjectId.value) return ctx.projects.value.find((p) => p.id === ctx.selectedProjectId.value) ?? null;
  return ctx.projects.value[0] ?? null;
});

watch(
  activeProject,
  (p) => {
    if (!p) return;
    editingId.value = p.id;
    form.value = {
      name: p.name,
      defaultBranch: p.defaultBranch,
      gitlabUrl: p.gitlabUrl || systemInfo.value?.gitlabUrl || 'https://gitlab.com',
      gitlabProjectId: p.gitlabProjectId || '',
      gitlabProjectPath: p.gitlabProjectPath || '',
      gitlabToken: '',
      gitlabWebhookSecret: '',
      postCommitStatus: p.postCommitStatus,
      postMrComment: p.postMrComment,
      maxRetries: p.maxRetries,
    };
  },
  { immediate: true },
);

async function loadMeta() {
  const [info, events] = await Promise.all([
    api.getSystemInfo(),
    api.getWebhookEvents(),
  ]);
  systemInfo.value = info;
  webhookEvents.value = events.events;
}

loadMeta();

const gitlabCiSnippet = computed(() => {
  const baseUrl = window.location.origin;
  const key = activeProject.value?.recordKey || '$CYDASH_RECORD_KEY';
  return `cypress:e2e:
  stage: test
  image: cypress/browsers:node-22.11.0-chrome-130.0.6723.69-1
  parallel: 4
  script:
    - npx cydash-runner \\
        --api "${baseUrl}" \\
        --key "${key}" \\
        --group "e2e" \\
        --spec-dir cypress/e2e
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`;
});

const webhookUrl = computed(() => {
  const slug = activeProject.value?.slug;
  return `${window.location.origin}/api/webhooks/gitlab${slug ? `/${slug}` : ''}`;
});

async function saveProject() {
  if (!activeProject.value) return;
  await api.updateProject(activeProject.value.id, {
    ...form.value,
    gitlabToken: form.value.gitlabToken || undefined,
    gitlabWebhookSecret: form.value.gitlabWebhookSecret || undefined,
  });
  form.value.gitlabToken = '';
  form.value.gitlabWebhookSecret = '';
  await ctx.loadProjects();
  ctx.showToast('Project & GitLab settings saved.');
}

async function rotateRecordKey() {
  if (!activeProject.value) return;
  await api.rotateKey(activeProject.value.id);
  await ctx.loadProjects();
  ctx.showToast('Generated new record key.');
}

async function createProject() {
  if (!createForm.value.name.trim()) return;
  const res = await api.createProject(createForm.value);
  await ctx.loadProjects();
  editingId.value = res.project.id;
  ctx.selectedProjectId.value = res.project.id;
  showCreate.value = false;
  createForm.value = { name: '', gitlabProjectPath: '', gitlabProjectId: '' };
  ctx.showToast(`Created project ${res.project.name}.`);
}
</script>

<template>
  <div>
    <header class="page-header">
      <div>
        <h1 class="page-title">GitLab &amp; Project Setup</h1>
        <p class="page-subtitle">Configure record keys, artifact storage, GitLab commit statuses, MR comments, and webhooks.</p>
      </div>
      <button type="button" class="btn btn-primary" @click="showCreate = !showCreate">
        <Plus :size="15" /> New project
      </button>
    </header>

    <div v-if="showCreate" class="panel panel-body" style="margin-bottom: 18px">
      <h3 class="panel-title" style="margin-bottom: 12px">Create Project</h3>
      <div class="form-grid">
        <div>
          <label class="field-label">Project name</label>
          <input v-model="createForm.name" class="input" placeholder="e.g. Billing Portal" />
        </div>
        <div>
          <label class="field-label">GitLab project path</label>
          <input v-model="createForm.gitlabProjectPath" class="input" placeholder="acme/billing-portal" />
        </div>
        <div>
          <label class="field-label">GitLab numeric project ID (optional)</label>
          <input v-model="createForm.gitlabProjectId" class="input" placeholder="1042" />
        </div>
      </div>
      <div style="display: flex; gap: 8px; margin-top: 14px">
        <button type="button" class="btn btn-primary" @click="createProject">Create</button>
        <button type="button" class="btn" @click="showCreate = false">Cancel</button>
      </div>
    </div>

    <div class="grid-2" v-if="systemInfo">
      <div class="panel panel-body">
        <h3 class="panel-title" style="margin-bottom: 8px">Server &amp; Artifact Storage</h3>
        <div class="kv-list">
          <div class="kv-row"><span>Storage driver</span><strong class="mono">{{ systemInfo.storageDriver }}</strong></div>
          <div class="kv-row" v-if="systemInfo.s3Bucket"><span>S3 bucket</span><strong class="mono">{{ systemInfo.s3Bucket }}</strong></div>
          <div class="kv-row"><span>Worker lease timeout</span><strong class="mono">{{ systemInfo.workerLeaseTimeoutSec }}s</strong></div>
          <div class="kv-row"><span>Default max retries</span><strong class="mono">{{ systemInfo.maxSpecRetries }}</strong></div>
          <div class="kv-row">
            <span>Global GitLab token</span>
            <StatusBadge :status="systemInfo.gitlabConfigured ? 'passed' : 'neutral'" :label="systemInfo.gitlabConfigured ? 'configured' : 'per-project'" />
          </div>
        </div>
      </div>

      <div class="panel panel-body" v-if="activeProject">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px">
          <h3 class="panel-title">Project Record Key</h3>
          <select v-model="editingId" class="select" style="width: auto; min-width: 170px">
            <option v-for="p in ctx.projects.value" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <p style="font-size: 12.5px; color: var(--text-muted); margin: 0 0 10px">
          Store this as <code>CYDASH_RECORD_KEY</code> in GitLab CI/CD Variables.
        </p>
        <div style="display: flex; gap: 8px; align-items: center">
          <input :value="activeProject.recordKey" readonly class="input mono" />
          <button type="button" class="btn" @click="rotateRecordKey" title="Rotate record key">
            <KeyRound :size="14" /> Rotate
          </button>
        </div>
        <div style="margin-top: 12px">
          <label class="field-label">GitLab Webhook URL (Pipeline + Job events)</label>
          <input :value="webhookUrl" readonly class="input mono" />
        </div>
      </div>
    </div>

    <div v-if="activeProject" class="panel" style="margin-bottom: 20px">
      <div class="panel-header">
        <h3 class="panel-title">GitLab Integration — {{ activeProject.name }}</h3>
        <button type="button" class="btn btn-primary btn-sm" @click="saveProject">
          <Save :size="13" /> Save settings
        </button>
      </div>
      <div class="panel-body">
        <div class="form-grid">
          <div>
            <label class="field-label">GitLab URL</label>
            <input v-model="form.gitlabUrl" class="input" placeholder="https://gitlab.com" />
          </div>
          <div>
            <label class="field-label">GitLab Project Path</label>
            <input v-model="form.gitlabProjectPath" class="input" placeholder="acme/storefront-web" />
          </div>
          <div>
            <label class="field-label">GitLab Project ID</label>
            <input v-model="form.gitlabProjectId" class="input" placeholder="1042" />
          </div>
          <div>
            <label class="field-label">Max lease retries per spec</label>
            <input v-model.number="form.maxRetries" type="number" min="0" max="5" class="input" />
          </div>
          <div>
            <label class="field-label">
              GitLab Access Token {{ activeProject.hasGitlabToken ? '(saved — leave blank to keep)' : '' }}
            </label>
            <input v-model="form.gitlabToken" type="password" class="input" placeholder="glpat-..." />
          </div>
          <div>
            <label class="field-label">
              Webhook Secret Token {{ activeProject.hasWebhookSecret ? '(saved — leave blank to keep)' : '' }}
            </label>
            <input v-model="form.gitlabWebhookSecret" type="password" class="input" placeholder="Optional X-Gitlab-Token" />
          </div>
        </div>

        <div class="toggle-row">
          <label class="check-label">
            <input v-model="form.postCommitStatus" type="checkbox" />
            Post commit statuses (<code>cydash/&lt;group&gt;</code>) to GitLab
          </label>
          <label class="check-label">
            <input v-model="form.postMrComment" type="checkbox" />
            Post / update summary comment on Merge Requests
          </label>
        </div>
      </div>
    </div>

    <div style="margin-bottom: 20px">
      <CodeSnippet label=".gitlab-ci.yml (parallel dynamic balancing)" :code="gitlabCiSnippet" />
    </div>

    <div class="panel">
      <div class="panel-header">
        <h3 class="panel-title">Recent GitLab Webhook Events</h3>
      </div>
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Event</th>
              <th>Summary</th>
              <th>Received</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="webhookEvents.length === 0">
              <td colspan="4" class="empty-state">No webhook events received yet.</td>
            </tr>
            <tr v-for="ev in webhookEvents" :key="ev.id">
              <td><StatusBadge :status="ev.status" /></td>
              <td class="mono" style="font-size: 12px">{{ ev.event_type }}</td>
              <td>{{ ev.summary }}</td>
              <td style="color: var(--text-muted)">{{ formatRelativeTime(ev.created_at) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.kv-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.kv-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  color: var(--text-secondary);
}
.kv-row:last-child {
  border-bottom: none;
}
.toggle-row {
  display: flex;
  gap: 24px;
  margin-top: 16px;
  flex-wrap: wrap;
}
.check-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
  cursor: pointer;
}
</style>
