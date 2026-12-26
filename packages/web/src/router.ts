import { createRouter, createWebHistory } from 'vue-router';
import OverviewView from './views/OverviewView.vue';
import RunsView from './views/RunsView.vue';
import RunDetailView from './views/RunDetailView.vue';
import FlakyView from './views/FlakyView.vue';
import SpecsView from './views/SpecsView.vue';
import SettingsView from './views/SettingsView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: OverviewView },
    { path: '/runs', name: 'runs', component: RunsView },
    { path: '/runs/:id', name: 'run-detail', component: RunDetailView },
    { path: '/flaky', name: 'flaky', component: FlakyView },
    { path: '/specs', name: 'specs', component: SpecsView },
    { path: '/settings', name: 'settings', component: SettingsView },
  ],
});
