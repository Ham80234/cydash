import type {
  Artifact,
  FlakyTestItem,
  OverviewData,
  Project,
  RunSummary,
  SpecAnalyticsItem,
  SpecExecution,
  TestResult,
  Worker,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text();
    let message = `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(text);
      if (parsed.error) message = parsed.error;
    } catch {
      if (text) message = text;
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getProjects: () => request<{ projects: Project[] }>('/api/projects'),
  createProject: (payload: Record<string, unknown>) =>
    request<{ project: Project }>('/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateProject: (id: string, payload: Record<string, unknown>) =>
    request<{ project: Project }>(`/api/projects/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  rotateKey: (id: string) =>
    request<{ project: Project }>(`/api/projects/${id}/rotate-key`, { method: 'POST' }),

  getOverview: (projectId?: string, days = 14) => {
    const qs = new URLSearchParams({ days: String(days) });
    if (projectId) qs.set('projectId', projectId);
    return request<OverviewData>(`/api/analytics/overview?${qs}`);
  },
  getFlaky: (projectId?: string, days = 30) => {
    const qs = new URLSearchParams({ days: String(days) });
    if (projectId) qs.set('projectId', projectId);
    return request<{ flakyTests: FlakyTestItem[]; days: number }>(`/api/analytics/flaky?${qs}`);
  },
  getSpecs: (projectId?: string, days = 30) => {
    const qs = new URLSearchParams({ days: String(days) });
    if (projectId) qs.set('projectId', projectId);
    return request<{ specs: SpecAnalyticsItem[]; days: number }>(`/api/analytics/specs?${qs}`);
  },

  getRuns: (params: { projectId?: string; status?: string; branch?: string; search?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params.projectId) qs.set('projectId', params.projectId);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.branch) qs.set('branch', params.branch);
    if (params.search) qs.set('search', params.search);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    return request<{ runs: RunSummary[]; total: number; branches: string[] }>(`/api/runs?${qs}`);
  },
  getRunDetail: (id: string) =>
    request<{
      run: RunSummary;
      workers: Worker[];
      specs: SpecExecution[];
      tests: TestResult[];
      artifacts: Artifact[];
      balance: { balanceScore: number; makespanMs: number; cumulativeMs: number; speedup: number; workerCount: number };
    }>(`/api/runs/${id}`),
  cancelRun: (id: string) => request<{ run: RunSummary }>(`/api/runs/${id}/cancel`, { method: 'POST' }),
  retryFailed: (id: string) => request<{ requeued: number; run: RunSummary }>(`/api/runs/${id}/retry-failed`, { method: 'POST' }),
  syncGitLab: (id: string) =>
    request<{ commitStatusSent: boolean; mrCommentSent: boolean; errors: string[] }>(`/api/runs/${id}/sync-gitlab`, {
      method: 'POST',
    }),

  getWebhookEvents: (projectId?: string) => {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return request<{ events: Array<{ id: string; event_type: string; status: string; summary: string; created_at: string }> }>(
      `/api/webhooks/events${qs}`,
    );
  },
  getSystemInfo: () =>
    request<{
      version: string;
      storageDriver: 'local' | 's3';
      s3Bucket: string | null;
      workerLeaseTimeoutSec: number;
      maxSpecRetries: number;
      gitlabConfigured: boolean;
      gitlabUrl: string;
      baseUrl: string;
    }>('/api/system/info'),
};
