import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DB } from '../db/index.js';
import type { AppConfig } from '../config.js';
import {
  cancelRun,
  claimNextSpec,
  heartbeatWorker,
  registerRun,
  reportSpecResult,
  retryFailedSpecs,
} from '../services/orchestrator.js';
import { computeParallelBalance } from '../services/analytics.js';
import { syncRunToGitLab } from '../services/gitlab.js';

const registerRunSchema = z.object({
  projectId: z.string().optional(),
  projectSlug: z.string().optional(),
  recordKey: z.string().optional(),
  ciBuildId: z.string().min(1),
  branch: z.string().optional(),
  commitSha: z.string().optional(),
  commitMessage: z.string().optional(),
  commitAuthor: z.string().optional(),
  pipelineId: z.string().optional(),
  pipelineUrl: z.string().optional(),
  mergeRequestIid: z.string().optional(),
  mergeRequestUrl: z.string().optional(),
  parallelTotal: z.number().int().min(1).max(200).optional(),
  groupName: z.string().optional(),
  browser: z.string().optional(),
  cypressVersion: z.string().optional(),
  specs: z.array(z.string()).default([]),
  workerName: z.string().min(1),
  nodeIndex: z.number().int().min(1).optional(),
  nodeTotal: z.number().int().min(1).optional(),
  gitlabJobId: z.string().optional(),
  gitlabJobUrl: z.string().optional(),
  runnerHost: z.string().optional(),
});

const claimSchema = z.object({
  workerId: z.string().min(1),
  leaseTimeoutSec: z.number().int().min(30).max(1800).optional(),
});

const heartbeatSchema = z.object({
  workerId: z.string().min(1),
  leaseTimeoutSec: z.number().int().min(30).max(1800).optional(),
});

const reportSpecSchema = z.object({
  specExecutionId: z.string().optional(),
  specPath: z.string().optional(),
  workerId: z.string().optional(),
  status: z.enum(['passed', 'failed', 'flaky', 'skipped']),
  durationMs: z.number().min(0),
  totalTests: z.number().int().min(0).optional(),
  passedTests: z.number().int().min(0).optional(),
  failedTests: z.number().int().min(0).optional(),
  flakyTests: z.number().int().min(0).optional(),
  skippedTests: z.number().int().min(0).optional(),
  errorSummary: z.string().optional(),
  tests: z
    .array(
      z.object({
        title: z.string(),
        fullTitle: z.string().optional(),
        status: z.enum(['passed', 'failed', 'flaky', 'pending', 'skipped']),
        durationMs: z.number().min(0),
        attempts: z.number().int().min(1).optional(),
        retries: z.number().int().min(0).optional(),
        errorMessage: z.string().optional(),
        errorStack: z.string().optional(),
      }),
    )
    .optional(),
});

function resolveProjectForRunner(db: DB, body: { projectId?: string; projectSlug?: string; recordKey?: string }, headerKey?: string) {
  const key = body.recordKey ?? headerKey;
  if (key) {
    return db.prepare('SELECT * FROM projects WHERE record_key = ?').get(key) as any;
  }
  if (body.projectId) {
    return db.prepare('SELECT * FROM projects WHERE id = ? OR slug = ?').get(body.projectId, body.projectId) as any;
  }
  if (body.projectSlug) {
    return db.prepare('SELECT * FROM projects WHERE slug = ?').get(body.projectSlug) as any;
  }
  return null;
}

export async function registerRunRoutes(app: FastifyInstance, db: DB, config: AppConfig) {
  // List runs with filtering & pagination
  app.get<{
    Querystring: {
      projectId?: string;
      status?: string;
      branch?: string;
      search?: string;
      limit?: string;
      offset?: string;
    };
  }>('/api/runs', async (req) => {
    const { projectId, status, branch, search } = req.query;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30)));
    const offset = Math.max(0, Number(req.query.offset ?? 0));

    const clauses: string[] = [];
    const params: any[] = [];

    if (projectId) {
      clauses.push('(r.project_id = ? OR p.slug = ?)');
      params.push(projectId, projectId);
    }
    if (status && status !== 'all') {
      clauses.push('r.status = ?');
      params.push(status);
    }
    if (branch) {
      clauses.push('r.branch = ?');
      params.push(branch);
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push('(r.commit_sha LIKE ? OR r.commit_message LIKE ? OR r.branch LIKE ? OR r.pipeline_id LIKE ? OR r.ci_build_id LIKE ?)');
      params.push(q, q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const totalRow = db.prepare(`
      SELECT COUNT(*) AS count
      FROM runs r
      JOIN projects p ON p.id = r.project_id
      ${whereSql}
    `).get(...params) as { count: number };

    const runs = db.prepare(`
      SELECT r.*, p.name AS project_name, p.slug AS project_slug,
        (SELECT COUNT(*) FROM workers w WHERE w.run_id = r.id) AS worker_count,
        (SELECT COUNT(*) FROM artifacts a WHERE a.run_id = r.id) AS artifact_count
      FROM runs r
      JOIN projects p ON p.id = r.project_id
      ${whereSql}
      ORDER BY r.created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    // Distinct branches for filter dropdown
    const branchRows = db.prepare(`
      SELECT DISTINCT r.branch FROM runs r
      JOIN projects p ON p.id = r.project_id
      ${projectId ? 'WHERE (r.project_id = ? OR p.slug = ?)' : ''}
      ORDER BY r.branch ASC
      LIMIT 50
    `).all(...(projectId ? [projectId, projectId] : [])) as Array<{ branch: string }>;

    return {
      runs,
      total: totalRow.count,
      limit,
      offset,
      branches: branchRows.map((b) => b.branch),
    };
  });

  // Detailed run view (includes workers, specs, tests, artifacts, parallel balance stats)
  app.get<{ Params: { id: string } }>('/api/runs/:id', async (req, reply) => {
    const run = db.prepare(`
      SELECT r.*, p.name AS project_name, p.slug AS project_slug,
             p.gitlab_url, p.gitlab_project_path, p.gitlab_project_id
      FROM runs r
      JOIN projects p ON p.id = r.project_id
      WHERE r.id = ?
    `).get(req.params.id) as any;

    if (!run) return reply.code(404).send({ error: 'Run not found' });

    const workers = db.prepare(`
      SELECT * FROM workers WHERE run_id = ? ORDER BY node_index ASC, started_at ASC
    `).all(run.id) as Array<any>;

    const specs = db.prepare(`
      SELECT se.*, w.worker_name, w.node_index
      FROM spec_executions se
      LEFT JOIN workers w ON w.id = se.worker_id
      WHERE se.run_id = ?
      ORDER BY COALESCE(se.started_at, '9999') ASC, se.estimated_duration_ms DESC
    `).all(run.id) as Array<any>;

    const tests = db.prepare(`
      SELECT * FROM test_results WHERE run_id = ? ORDER BY
        CASE status WHEN 'failed' THEN 0 WHEN 'flaky' THEN 1 WHEN 'passed' THEN 2 ELSE 3 END,
        spec_path ASC, duration_ms DESC
    `).all(run.id) as Array<any>;

    const artifacts = db.prepare(`
      SELECT * FROM artifacts WHERE run_id = ? ORDER BY created_at ASC
    `).all(run.id) as Array<any>;

    const balance = computeParallelBalance(specs, workers);

    return {
      run,
      workers,
      specs,
      tests,
      artifacts,
      balance,
    };
  });

  // Register a run (or join an existing parallel run) from a GitLab CI job
  app.post('/api/runs/register', async (req, reply) => {
    const parsed = registerRunSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid register payload', details: parsed.error.flatten() });
    }
    const headerKey = typeof req.headers['x-cydash-key'] === 'string' ? req.headers['x-cydash-key'] : undefined;
    const project = resolveProjectForRunner(db, parsed.data, headerKey);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found or invalid record key' });
    }

    const res = registerRun(db, {
      ...parsed.data,
      projectId: project.id,
      maxRetries: project.max_retries ?? config.maxSpecRetries,
    });

    if (res.created) {
      // Best-effort initial GitLab commit status ("running")
      syncRunToGitLab(db, config, res.run.id).catch(() => {});
    }

    return reply.code(res.created ? 201 : 200).send(res);
  });

  // Claim next spec using LPT (longest estimated duration first)
  app.post<{ Params: { id: string } }>('/api/runs/:id/claim', async (req, reply) => {
    const parsed = claimSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid claim payload', details: parsed.error.flatten() });
    }
    try {
      const result = claimNextSpec(
        db,
        req.params.id,
        parsed.data.workerId,
        parsed.data.leaseTimeoutSec ?? config.workerLeaseTimeoutSec,
      );
      return result;
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
  });

  // Worker heartbeat to keep spec lease alive
  app.post<{ Params: { id: string } }>('/api/runs/:id/heartbeat', async (req, reply) => {
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid heartbeat payload', details: parsed.error.flatten() });
    }
    return heartbeatWorker(
      db,
      req.params.id,
      parsed.data.workerId,
      parsed.data.leaseTimeoutSec ?? config.workerLeaseTimeoutSec,
    );
  });

  // Report completed spec result and individual test outcomes
  app.post<{ Params: { id: string } }>('/api/runs/:id/specs/report', async (req, reply) => {
    const parsed = reportSpecSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid spec report payload', details: parsed.error.flatten() });
    }
    if (!parsed.data.specExecutionId && !parsed.data.specPath) {
      return reply.code(400).send({ error: 'Either specExecutionId or specPath is required' });
    }
    try {
      const result = reportSpecResult(db, {
        runId: req.params.id,
        ...parsed.data,
      });
      if (result.justFinished) {
        syncRunToGitLab(db, config, req.params.id).catch(() => {});
      }
      return result;
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
  });

  // Cancel an in-progress run
  app.post<{ Params: { id: string } }>('/api/runs/:id/cancel', async (req, reply) => {
    const run = cancelRun(db, req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    syncRunToGitLab(db, config, req.params.id).catch(() => {});
    return { run };
  });

  // Re-queue failed specs so runners can pick them up again
  app.post<{ Params: { id: string } }>('/api/runs/:id/retry-failed', async (req, reply) => {
    const result = retryFailedSpecs(db, req.params.id);
    if (!result) return reply.code(404).send({ error: 'Run not found' });
    return result;
  });

  // Manually trigger GitLab status + MR comment sync
  app.post<{ Params: { id: string } }>('/api/runs/:id/sync-gitlab', async (req, reply) => {
    const run = db.prepare('SELECT id FROM runs WHERE id = ?').get(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    const syncResult = await syncRunToGitLab(db, config, req.params.id);
    return syncResult;
  });

  // Delete a run
  app.delete<{ Params: { id: string } }>('/api/runs/:id', async (req, reply) => {
    const info = db.prepare('DELETE FROM runs WHERE id = ?').run(req.params.id);
    if (info.changes === 0) return reply.code(404).send({ error: 'Run not found' });
    return { deleted: true };
  });
}
