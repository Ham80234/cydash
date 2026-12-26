import fs from 'node:fs';
import path from 'node:path';

export interface GitLabEnvMeta {
  ciBuildId: string;
  branch: string;
  commitSha: string;
  commitMessage: string;
  commitAuthor: string;
  pipelineId?: string;
  pipelineUrl?: string;
  mergeRequestIid?: string;
  mergeRequestUrl?: string;
  nodeIndex: number;
  nodeTotal: number;
  workerName: string;
  gitlabJobId?: string;
  gitlabJobUrl?: string;
  runnerHost?: string;
}

export function detectGitLabEnv(env: NodeJS.ProcessEnv = process.env): GitLabEnvMeta {
  const nodeIndex = Math.max(1, Number(env.CI_NODE_INDEX ?? 1));
  const nodeTotal = Math.max(1, Number(env.CI_NODE_TOTAL ?? 1));
  const pipelineId = env.CI_PIPELINE_ID;
  const projectUrl = env.CI_PROJECT_URL;
  const mrIid = env.CI_MERGE_REQUEST_IID;
  const jobName = env.CI_JOB_NAME || 'cypress-e2e';
  const workerName = nodeTotal > 1 && !jobName.includes(`${nodeIndex}/${nodeTotal}`)
    ? `${jobName} ${nodeIndex}/${nodeTotal}`
    : jobName;

  return {
    ciBuildId: env.CYDASH_BUILD_ID || pipelineId || `local-${Date.now()}`,
    branch: env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME || env.CI_COMMIT_BRANCH || env.CI_COMMIT_REF_NAME || 'main',
    commitSha: env.CI_COMMIT_SHA || '',
    commitMessage: (env.CI_COMMIT_TITLE || env.CI_COMMIT_MESSAGE || '').split('\n')[0],
    commitAuthor: env.CI_COMMIT_AUTHOR || env.GITLAB_USER_NAME || '',
    pipelineId,
    pipelineUrl: env.CI_PIPELINE_URL || (projectUrl && pipelineId ? `${projectUrl}/-/pipelines/${pipelineId}` : undefined),
    mergeRequestIid: mrIid,
    mergeRequestUrl: projectUrl && mrIid ? `${projectUrl}/-/merge_requests/${mrIid}` : undefined,
    nodeIndex,
    nodeTotal,
    workerName,
    gitlabJobId: env.CI_JOB_ID,
    gitlabJobUrl: env.CI_JOB_URL,
    runnerHost: env.CI_RUNNER_DESCRIPTION || env.HOSTNAME,
  };
}

export class CyDashClient {
  private readonly baseUrl: string;
  private readonly recordKey?: string;

  constructor(options: { baseUrl: string; recordKey?: string }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.recordKey = options.recordKey;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.recordKey) {
      h['x-cydash-key'] = this.recordKey;
    }
    return h;
  }

  async registerRun(payload: Record<string, unknown>) {
    const res = await fetch(`${this.baseUrl}/api/runs/register`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ ...payload, recordKey: this.recordKey }),
    });
    if (!res.ok) {
      throw new Error(`CyDash register failed (${res.status}): ${await res.text()}`);
    }
    return res.json() as Promise<{ run: any; worker: any; created: boolean }>;
  }

  async claimNextSpec(runId: string, workerId: string, leaseTimeoutSec?: number) {
    const res = await fetch(`${this.baseUrl}/api/runs/${runId}/claim`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ workerId, leaseTimeoutSec }),
    });
    if (!res.ok) {
      throw new Error(`CyDash claim failed (${res.status}): ${await res.text()}`);
    }
    return res.json() as Promise<{
      done: boolean;
      runStatus: string;
      spec: { id: string; specPath: string; estimatedDurationMs: number; claimAttempt: number; leaseExpiresAt: string } | null;
      remainingPending: number;
      activeClaimed: number;
    }>;
  }

  async heartbeat(runId: string, workerId: string, leaseTimeoutSec?: number) {
    const res = await fetch(`${this.baseUrl}/api/runs/${runId}/heartbeat`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ workerId, leaseTimeoutSec }),
    });
    if (!res.ok) return null;
    return res.json();
  }

  async reportSpec(runId: string, payload: Record<string, unknown>) {
    const res = await fetch(`${this.baseUrl}/api/runs/${runId}/specs/report`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`CyDash report failed (${res.status}): ${await res.text()}`);
    }
    return res.json();
  }

  async uploadArtifact(
    runId: string,
    filePath: string,
    meta: { specExecutionId?: string; specPath?: string; testTitle?: string; kind?: 'screenshot' | 'video' | 'log' },
  ) {
    const data = await fs.promises.readFile(filePath);
    const form = new FormData();
    if (meta.specExecutionId) form.append('specExecutionId', meta.specExecutionId);
    if (meta.specPath) form.append('specPath', meta.specPath);
    if (meta.testTitle) form.append('testTitle', meta.testTitle);
    if (meta.kind) form.append('kind', meta.kind);
    form.append('file', new Blob([data]), path.basename(filePath));

    const res = await fetch(`${this.baseUrl}/api/runs/${runId}/artifacts`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) {
      throw new Error(`CyDash artifact upload failed (${res.status}): ${await res.text()}`);
    }
    return res.json();
  }
}
