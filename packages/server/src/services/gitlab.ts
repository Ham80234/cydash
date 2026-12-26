import crypto from 'node:crypto';
import type { DB } from '../db/index.js';
import type { AppConfig } from '../config.js';
import { cancelRun } from './orchestrator.js';

export interface GitLabSyncResult {
  commitStatusSent: boolean;
  mrCommentSent: boolean;
  errors: string[];
}

function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function buildMrSummaryMarkdown(db: DB, run: any, dashboardUrl: string): string {
  const statusEmoji =
    run.status === 'passed' ? 'Passed' : run.status === 'failed' ? 'Failed' : run.status === 'running' ? 'Running' : run.status;
  const speedup = run.duration_ms > 0 ? (run.cumulative_spec_ms / run.duration_ms).toFixed(1) : '1.0';
  const failedSpecs = db.prepare(`
    SELECT spec_path, error_summary
    FROM spec_executions
    WHERE run_id = ? AND status = 'failed'
    ORDER BY spec_path ASC
    LIMIT 10
  `).all(run.id) as Array<{ spec_path: string; error_summary: string | null }>;

  const flakySpecs = db.prepare(`
    SELECT spec_path, flaky_tests
    FROM spec_executions
    WHERE run_id = ? AND status = 'flaky'
    ORDER BY spec_path ASC
    LIMIT 10
  `).all(run.id) as Array<{ spec_path: string; flaky_tests: number }>;

  const lines = [
    `<!-- cydash-run:${run.group_name} -->`,
    `### CyDash Cypress Report — **${statusEmoji}** (\`${run.group_name}\`)`,
    '',
    `| Metric | Value |`,
    `| --- | --- |`,
    `| Specs | ${run.passed_specs} passed, ${run.failed_specs} failed, ${run.flaky_specs} flaky (${run.total_specs} total) |`,
    `| Tests | ${run.passed_tests} passed, ${run.failed_tests} failed, ${run.flaky_tests} flaky, ${run.skipped_tests} skipped |`,
    `| Wall time | ${formatDuration(run.duration_ms)} (${speedup}x speedup across ${run.parallel_total} parallel nodes) |`,
    `| Commit | \`${(run.commit_sha || '').slice(0, 8)}\` |`,
    '',
    `[View full timeline, screenshots & videos in CyDash](${dashboardUrl}/runs/${run.id})`,
  ];

  if (failedSpecs.length > 0) {
    lines.push('', '#### Failed Specs');
    for (const s of failedSpecs) {
      const msg = s.error_summary ? ` — ${s.error_summary.split('\n')[0].slice(0, 140)}` : '';
      lines.push(`- \`${s.spec_path}\`${msg}`);
    }
  }

  if (flakySpecs.length > 0) {
    lines.push('', '#### Flaky Specs (passed on retry)');
    for (const s of flakySpecs) {
      lines.push(`- \`${s.spec_path}\` (${s.flaky_tests} flaky test${s.flaky_tests === 1 ? '' : 's'})`);
    }
  }

  return lines.join('\n');
}

export async function syncRunToGitLab(
  db: DB,
  config: AppConfig,
  runId: string,
): Promise<GitLabSyncResult> {
  const result: GitLabSyncResult = { commitStatusSent: false, mrCommentSent: false, errors: [] };
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as any;
  if (!run) return result;

  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(run.project_id) as any;
  if (!project) return result;

  const gitlabUrl = (project.gitlab_url || config.gitlab.url || '').replace(/\/+$/, '');
  const token = project.gitlab_token || config.gitlab.token;
  const projectRef = project.gitlab_project_id || project.gitlab_project_path;

  if (!gitlabUrl || !token || !projectRef) {
    return result;
  }

  const encodedProject = encodeURIComponent(String(projectRef));
  const dashboardUrl = config.baseUrl.replace(/\/+$/, '');
  const headers = {
    'PRIVATE-TOKEN': token,
    'Content-Type': 'application/json',
  };

  // 1. Commit status
  if (project.post_commit_status && run.commit_sha) {
    const state =
      run.status === 'passed'
        ? 'success'
        : run.status === 'failed'
          ? 'failed'
          : run.status === 'cancelled'
            ? 'canceled'
            : 'running';
    const description =
      run.status === 'running'
        ? `${run.completed_specs}/${run.total_specs} specs completed`
        : `${run.passed_specs} passed, ${run.failed_specs} failed, ${run.flaky_specs} flaky (${formatDuration(run.duration_ms)})`;

    try {
      const res = await fetch(`${gitlabUrl}/api/v4/projects/${encodedProject}/statuses/${run.commit_sha}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          state,
          name: `cydash/${run.group_name}`,
          target_url: `${dashboardUrl}/runs/${run.id}`,
          description: description.slice(0, 255),
        }),
      });
      if (!res.ok) {
        result.errors.push(`GitLab commit status HTTP ${res.status}`);
      } else {
        result.commitStatusSent = true;
      }
    } catch (err) {
      result.errors.push(`GitLab commit status error: ${(err as Error).message}`);
    }
  }

  // 2. Merge request note upsert
  if (project.post_mr_comment && run.merge_request_iid && run.status !== 'running') {
    const body = buildMrSummaryMarkdown(db, run, dashboardUrl);
    try {
      if (run.mr_note_id) {
        const res = await fetch(
          `${gitlabUrl}/api/v4/projects/${encodedProject}/merge_requests/${run.merge_request_iid}/notes/${run.mr_note_id}`,
          {
            method: 'PUT',
            headers,
            body: JSON.stringify({ body }),
          },
        );
        if (res.ok) {
          result.mrCommentSent = true;
          return result;
        }
      }

      const createRes = await fetch(
        `${gitlabUrl}/api/v4/projects/${encodedProject}/merge_requests/${run.merge_request_iid}/notes`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ body }),
        },
      );
      if (!createRes.ok) {
        result.errors.push(`GitLab MR note HTTP ${createRes.status}`);
      } else {
        const note = (await createRes.json()) as { id?: number };
        if (note.id) {
          db.prepare('UPDATE runs SET mr_note_id = ? WHERE id = ?').run(note.id, run.id);
        }
        result.mrCommentSent = true;
      }
    } catch (err) {
      result.errors.push(`GitLab MR note error: ${(err as Error).message}`);
    }
  }

  return result;
}

export function verifyGitLabWebhookToken(expected: string | undefined | null, received: string | undefined): boolean {
  if (!expected) return true;
  if (!received) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function handleGitLabWebhook(
  db: DB,
  eventHeader: string | undefined,
  payload: any,
  projectIdHint?: string,
) {
  const objectKind = String(payload?.object_kind ?? eventHeader ?? 'unknown');
  const gitlabProjectId = payload?.project?.id ? String(payload.project.id) : null;
  const gitlabProjectPath = payload?.project?.path_with_namespace ? String(payload.project.path_with_namespace) : null;

  let project: any = null;
  if (projectIdHint) {
    project = db.prepare('SELECT * FROM projects WHERE id = ? OR slug = ?').get(projectIdHint, projectIdHint);
  }
  if (!project && gitlabProjectId) {
    project = db.prepare('SELECT * FROM projects WHERE gitlab_project_id = ?').get(gitlabProjectId);
  }
  if (!project && gitlabProjectPath) {
    project = db.prepare('SELECT * FROM projects WHERE gitlab_project_path = ?').get(gitlabProjectPath);
  }

  let status: 'processed' | 'ignored' | 'failed' = 'ignored';
  let summary = `Received ${objectKind} event`;

  if (objectKind === 'pipeline') {
    const pipelineId = payload?.object_attributes?.id ? String(payload.object_attributes.id) : null;
    const pipelineStatus = String(payload?.object_attributes?.status ?? '');
    summary = `Pipeline #${pipelineId ?? '?'} status → ${pipelineStatus}`;

    if (pipelineId && pipelineStatus === 'canceled') {
      const runs = db.prepare('SELECT id FROM runs WHERE pipeline_id = ? AND status = ?').all(
        pipelineId,
        'running',
      ) as Array<{ id: string }>;
      for (const r of runs) {
        cancelRun(db, r.id);
      }
      status = runs.length > 0 ? 'processed' : 'ignored';
      if (runs.length > 0) {
        summary += ` (cancelled ${runs.length} active run${runs.length === 1 ? '' : 's'})`;
      }
    } else if (pipelineId) {
      status = 'processed';
    }
  } else if (objectKind === 'build') {
    const jobId = payload?.build_id ? String(payload.build_id) : null;
    const jobStatus = String(payload?.build_status ?? '');
    const jobName = String(payload?.build_name ?? 'job');
    summary = `Job ${jobName} (#${jobId ?? '?'}) → ${jobStatus}`;

    if (jobId && (jobStatus === 'canceled' || jobStatus === 'failed')) {
      const worker = db.prepare('SELECT * FROM workers WHERE gitlab_job_id = ?').get(jobId) as any;
      if (worker) {
        const now = new Date().toISOString();
        db.prepare(`UPDATE workers SET status = ?, finished_at = COALESCE(finished_at, ?) WHERE id = ?`).run(
          jobStatus === 'canceled' ? 'cancelled' : 'stale',
          now,
          worker.id,
        );
        // Immediately release any claimed spec so healthy sibling GitLab jobs can pick it up
        db.prepare(`
          UPDATE spec_executions
          SET status = 'pending', worker_id = NULL, lease_expires_at = NULL, claimed_at = NULL, started_at = NULL
          WHERE worker_id = ? AND status = 'claimed'
        `).run(worker.id);
        status = 'processed';
        summary += ` (released claimed specs for sibling workers)`;
      }
    }
  }

  const eventId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO webhook_events (id, project_id, source, event_type, status, summary, payload_json)
    VALUES (?, ?, 'gitlab', ?, ?, ?, ?)
  `).run(
    eventId,
    project?.id ?? null,
    objectKind,
    status,
    summary,
    JSON.stringify(payload ?? {}).slice(0, 20000),
  );

  return { id: eventId, status, summary, projectId: project?.id ?? null };
}
