<script setup lang="ts">
import { computed, onMounted, onUnmounted, provide, ref, watch } from 'vue';
import { useRoute, RouterLink, RouterView } from 'vue-router';
import {
  Activity,
  AlertTriangle,
  Clock,
  GitBranch,
  LayoutDashboard,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-vue-next';
import { api } from './api';
import type { Project } from './types';

const route = useRoute();
const projects = ref<Project[]>([]);
const selectedProjectId = ref<string>(localStorage.getItem('cydash:project') || '');
const theme = ref<'light' | 'dark'>((localStorage.getItem('cydash:theme') as 'light' | 'dark') || 'light');
const refreshTick = ref(0);
const toastMsg = ref<string | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

function applyTheme(next: 'light' | 'dark') {
  theme.value = next;
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('cydash:theme', next);
}

function toggleTheme() {
  applyTheme(theme.value === 'light' ? 'dark' : 'light');
}

function showToast(msg: string) {
  toastMsg.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastMsg.value = null), 2600);
}

async function loadProjects() {
  try {
    const res = await api.getProjects();
    projects.value = res.projects;
    if (selectedProjectId.value && !res.projects.some((p) => p.id === selectedProjectId.value)) {
      selectedProjectId.value = '';
    }
  } catch {
    // ignore startup errors
  }
}

watch(selectedProjectId, (val) => {
  localStorage.setItem('cydash:project', val);
});

const navItems = computed(() => [
  { to: '/', label: 'Overview', icon: LayoutDashboard, active: route.name === 'overview' },
  { to: '/runs', label: 'Runs', icon: GitBranch, active: route.name === 'runs' || route.name === 'run-detail' },
  { to: '/flaky', label: 'Flaky Tests', icon: AlertTriangle, active: route.name === 'flaky' },
  { to: '/specs', label: 'Spec Timings', icon: Clock, active: route.name === 'specs' },
  { to: '/settings', label: 'GitLab & Setup', icon: Settings, active: route.name === 'settings' },
]);

function triggerRefresh() {
  refreshTick.value += 1;
}

provide('cydash', {
  projects,
  selectedProjectId,
  refreshTick,
  loadProjects,
  triggerRefresh,
  showToast,
});

onMounted(() => {
  applyTheme(theme.value);
  loadProjects();
  pollTimer = setInterval(() => {
    refreshTick.value += 1;
  }, 8000);
});

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-mark">cy</div>
        <div class="brand-text">
          <span class="brand-name">CyDash</span>
          <span class="brand-sub">GitLab CI Orchestrator</span>
        </div>
      </div>

      <div class="project-picker">
        <label for="project-select">Project</label>
        <select id="project-select" v-model="selectedProjectId" class="select">
          <option value="">All projects</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </div>

      <nav class="nav-list" aria-label="Primary navigation">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="nav-item"
          :class="{ active: item.active }"
        >
          <component :is="item.icon" :size="17" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>

      <div class="sidebar-footer">
        <div class="live-indicator">
          <span><span class="live-dot pulsing" />Live sync (8s)</span>
          <button type="button" class="btn btn-sm btn-ghost" title="Refresh now" @click="triggerRefresh">
            <RefreshCw :size="13" />
          </button>
        </div>
        <button type="button" class="btn btn-sm" style="width: 100%" @click="toggleTheme">
          <Sun v-if="theme === 'dark'" :size="14" />
          <Moon v-else :size="14" />
          <span>{{ theme === 'dark' ? 'Light theme' : 'Dark theme' }}</span>
        </button>
      </div>
    </aside>

    <div class="mobile-topbar">
      <div style="display: flex; align-items: center; gap: 8px">
        <div class="brand-mark" style="width: 26px; height: 26px; font-size: 11px">cy</div>
        <strong>CyDash</strong>
      </div>
      <div style="display: flex; align-items: center; gap: 6px">
        <RouterLink to="/" class="btn btn-sm btn-ghost">Overview</RouterLink>
        <RouterLink to="/runs" class="btn btn-sm btn-ghost">Runs</RouterLink>
        <RouterLink to="/flaky" class="btn btn-sm btn-ghost">Flaky</RouterLink>
        <button type="button" class="btn btn-sm btn-ghost" @click="toggleTheme">
          <Activity :size="14" v-if="false" />
          <Sun v-if="theme === 'dark'" :size="14" />
          <Moon v-else :size="14" />
        </button>
      </div>
    </div>

    <main class="main-area">
      <RouterView />
    </main>

    <Transition name="fade">
      <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
    </Transition>
  </div>
</template>
