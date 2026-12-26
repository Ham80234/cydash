import crypto from 'node:crypto';
import type { DB } from '../db/index.js';

export interface RegisterRunInput {
  projectId: string;
  ciBuildId: string;
  branch?: string;
  commitSha?: string;
  commitMessage?: string;
  commitAuthor?: string;
  pipelineId?: string;
  pipelineUrl?: string;
  mergeRequestIid?: string;
  mergeRequestUrl?: string;
  parallelTotal?: number;
  groupName?: string;
  browser?: string;
  cypressVersion?: string;
  specs: string[];
  workerName: string;
  nodeIndex?: number;
  nodeTotal?: number;
  gitlabJobId?: string;
  gitlabJobUrl?: string;
  runnerHost?: string;
  maxRetries?: number;
}

export interface TestResultInput {
  title: string;
  fullTitle?: string;
  status: 'passed' | 'failed' | 'flaky' | 'pending' | 'skipped';
  durationMs: number;
  attempts?: number;
  retries?: number;
  errorMessage?: string;
  errorStack?: string;
}

export interface ReportSpecInput {
  runId: string;
  specExecutionId?: string;
  specPath?: string;
  workerId?: string;
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  durationMs: number;
  totalTests?: number;
  passedTests?: number;
  failedTests?: number;
  flakyTests?: number;
  skippedTests?: number;
  errorSummary?: string;
  tests?: TestResultInput[];
}

export interface ClaimSpecResult {
  done: boolean;
  runStatus: string;
  spec: {
    id: string;
    specPath: string;
    estimatedDurationMs: number;
    claimAttempt: number;
    leaseExpiresAt: string;
  } | null;
  remainingPending: number;
  activeClaimed: number;
}

const DEFAULT_SPEC_ESTIMATE_MS = 30_000;

export function estimateSpecDurations(db: DB, projectId: string, specs: string[]): Map<string, number> {
  const estimates = new Map<string, number>();
  const stmt = db.prepare(`
    SELECT actual_duration_ms
    FROM spec_executions
    WHERE project_id = ? AND spec_path = ? AND actual_duration_ms IS NOT NULL
      AND status IN ('passed', 'failed', 'flaky')
    ORDER BY finished_at DESC
    LIMIT 10
  `);

  for (const spec of specs) {
    const rows = stmt.all(projectId, spec) as Array<{ actual_duration_ms: number }>;
    if (rows.length === 0) {
      estimates.set(spec, DEFAULT_SPEC_ESTIMATE_MS);
      continue;
    }
    // Recency-weighted moving average (most recent runs carry more weight)
    let weightedSum = 0;
    let totalWeight = 0;
    rows.forEach((row, idx) => {
      const weight = rows.length - idx;
      weightedSum += row.actual_duration_ms * weight;
      totalWeight += weight;
    });
    estimates.set(spec, Math.max(1000, Math.round(weightedSum / totalWeight)));
  }

  return estimates;
}

function nowIso(): string {
  return new Date().toISOString();
}

function addSecondsIso(sec: number): string {
  return new Date(Date.now() + sec * 1000).toISOString();
}

function recomputeRunAggregates(db: DB, runId: string): { run: any; justFinished: boolean } {
  const current = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as any;
  if (!current) {
    throw new Error(`Run not found: ${runId}`);
  }

  const specStats = db.prepare(`
    SELECT
      COUNT(*) AS total_specs,
      SUM(CASE WHEN status IN ('passed', 'failed', 'flaky', 'skipped') THEN 1 ELSE 0 END) AS completed_specs,
      SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END) AS passed_specs,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_specs,
      SUM(CASE WHEN status = 'flaky' THEN 1 ELSE 0 END) AS flaky_specs,
      SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped_specs,
      SUM(CASE WHEN status IN ('pending', 'claimed') THEN 1 ELSE 0 END) AS active_specs,
      COALESCE(SUM(total_tests), 0) AS total_tests,
      COALESCE(SUM(passed_tests), 0) AS passed_tests,
      COALESCE(SUM(failed_tests), 0) AS failed_tests,
      COALESCE(SUM(flaky_tests), 0) AS flaky_tests,
      COALESCE(SUM(skipped_tests), 0) AS skipped_tests,
      COALESCE(SUM(actual_duration_ms), 0) AS cumulative_spec_ms
    FROM spec_executions
    WHERE run_id = ?
  `).get(runId) as any;

  const totalSpecs = specStats.total_specs ?? 0;
  const completedSpecs = specStats.completed_specs ?? 0;
  const failedSpecs = specStats.failed_specs ?? 0;
  const activeSpecs = specStats.active_specs ?? 0;

  let nextStatus = current.status as string;
  let finishedAt = current.finished_at as string | null;
  let justFinished = false;

  if (current.status === 'running' && totalSpecs > 0 && activeSpecs === 0) {
    nextStatus = failedSpecs > 0 ? 'failed' : 'passed';
    finishedAt = nowIso();
    justFinished = true;
    db.prepare(`
      UPDATE workers
      SET status = CASE WHEN status IN ('active', 'idle') THEN 'finished' ELSE status END,
          finished_at = COALESCE(finished_at, ?)
      WHERE run_id = ?
    `).run(finishedAt, runId);
  }

  const startedMs = current.started_at ? Date.parse(current.started_at) : Date.parse(current.created_at);
  const endMs = finishedAt ? Date.parse(finishedAt) : Date.now();
  const durationMs = Number.isFinite(startedMs) ? Math.max(0, endMs - startedMs) : 0;

  db.prepare(`
    UPDATE runs SET
      status = ?,
      total_specs = ?,
      completed_specs = ?,
      passed_specs = ?,
      failed_specs = ?,
      flaky_specs = ?,
      skipped_specs = ?,
      total_tests = ?,
      passed_tests = ?,
      failed_tests = ?,
      flaky_tests = ?,
      skipped_tests = ?,
      duration_ms = ?,
      cumulative_spec_ms = ?,
      finished_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    nextStatus,
    totalSpecs,
    completedSpecs,
    specStats.passed_specs ?? 0,
    failedSpecs,
    specStats.flaky_specs ?? 0,
    specStats.skipped_specs ?? 0,
    specStats.total_tests ?? 0,
    specStats.passed_tests ?? 0,
    specStats.failed_tests ?? 0,
    specStats.flaky_tests ?? 0,
    specStats.skipped_tests ?? 0,
    durationMs,
    specStats.cumulative_spec_ms ?? 0,
    finishedAt,
    nowIso(),
    runId,
  );

  const updated = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId);
  return { run: updated, justFinished };
}

export function reclaimStaleLeases(db: DB, runId: string): number {
  const now = nowIso();
  const staleSpecs = db.prepare(`
    SELECT id, worker_id, claim_attempt, max_retries
    FROM spec_executions
    WHERE run_id = ? AND status = 'claimed' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?
  `).all(runId, now) as Array<{ id: string; worker_id: string | null; claim_attempt: number; max_retries: number }>;

  if (staleSpecs.length === 0) return 0;

  const workerStaleStmt = db.prepare(`
    UPDATE workers SET status = 'stale' WHERE id = ? AND status = 'active'
  `);
  const requeueStmt = db.prepare(`
    UPDATE spec_executions
    SET status = 'pending', worker_id = NULL, lease_expires_at = NULL, claimed_at = NULL, started_at = NULL
    WHERE id = ?
  `);
  const failStmt = db.prepare(`
    UPDATE spec_executions
    SET status = 'failed', lease_expires_at = NULL, finished_at = ?, error_summary = 'Worker lease expired after maximum retry attempts'
    WHERE id = ?
  `);

  for (const spec of staleSpecs) {
    if (spec.worker_id) {
      workerStaleStmt.run(spec.worker_id);
    }
    if (spec.claim_attempt <= spec.max_retries) {
      requeueStmt.run(spec.id);
    } else {
      failStmt.run(now, spec.id);
    }
  }

  return staleSpecs.length;
}

export function registerRun(db: DB, input: RegisterRunInput) {
  const groupName = input.groupName?.trim() || 'e2e';
  const normalizedSpecs = Array.from(new Set(input.specs.map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean))).sort();

  const tx = db.transaction(() => {
    let run = db.prepare(`
      SELECT * FROM runs
      WHERE project_id = ? AND ci_build_id = ? AND group_name = ?
    `).get(input.projectId, input.ciBuildId, groupName) as any;

    const now = nowIso();
    let created = false;

    if (!run) {
      created = true;
      const runId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO runs (
          id, project_id, ci_build_id, status, branch, commit_sha, commit_message, commit_author,
          pipeline_id, pipeline_url, merge_request_iid, merge_request_url,
          parallel_total, group_name, browser, cypress_version, total_specs,
          created_at, started_at, updated_at
        ) VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        runId,
        input.projectId,
        input.ciBuildId,
        input.branch ?? 'main',
        input.commitSha ?? '',
        input.commitMessage ?? '',
        input.commitAuthor ?? '',
        input.pipelineId ?? null,
        input.pipelineUrl ?? null,
        input.mergeRequestIid ?? null,
        input.mergeRequestUrl ?? null,
        Math.max(1, input.parallelTotal ?? input.nodeTotal ?? 1),
        groupName,
        input.browser ?? 'chrome',
        input.cypressVersion ?? '',
        normalizedSpecs.length,
        now,
        now,
        now,
      );
      run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId);
    } else if (input.parallelTotal && input.parallelTotal > run.parallel_total) {
      db.prepare('UPDATE runs SET parallel_total = ?, updated_at = ? WHERE id = ?').run(
        input.parallelTotal,
        now,
        run.id,
      );
      run.parallel_total = input.parallelTotal;
    }

    // Insert any newly discovered specs idempotently with historical LPT duration estimates
    if (normalizedSpecs.length > 0) {
      const existingSpecs = new Set(
        (db.prepare('SELECT spec_path FROM spec_executions WHERE run_id = ?').all(run.id) as Array<{ spec_path: string }>).map(
          (r) => r.spec_path,
        ),
      );
      const missingSpecs = normalizedSpecs.filter((s) => !existingSpecs.has(s));
      if (missingSpecs.length > 0) {
        const estimates = estimateSpecDurations(db, input.projectId, missingSpecs);
        const insertSpec = db.prepare(`
          INSERT INTO spec_executions (
            id, run_id, project_id, spec_path, status, estimated_duration_ms, max_retries
          ) VALUES (?, ?, ?, ?, 'pending', ?, ?)
        `);
        const maxRetries = input.maxRetries ?? 2;
        for (const spec of missingSpecs) {
          insertSpec.run(
            crypto.randomUUID(),
            run.id,
            input.projectId,
            spec,
            estimates.get(spec) ?? DEFAULT_SPEC_ESTIMATE_MS,
            maxRetries,
          );
        }
      }
    }

    // Register or refresh worker node
    let worker = db.prepare('SELECT * FROM workers WHERE run_id = ? AND worker_name = ?').get(
      run.id,
      input.workerName,
    ) as any;

    if (!worker) {
      const workerId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO workers (
          id, run_id, worker_name, node_index, node_total, gitlab_job_id, gitlab_job_url,
          runner_host, status, last_heartbeat_at, started_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `).run(
        workerId,
        run.id,
        input.workerName,
        input.nodeIndex ?? 1,
        input.nodeTotal ?? input.parallelTotal ?? 1,
        input.gitlabJobId ?? null,
        input.gitlabJobUrl ?? null,
        input.runnerHost ?? null,
        now,
        now,
      );
      worker = db.prepare('SELECT * FROM workers WHERE id = ?').get(workerId);
    } else {
      db.prepare(`
        UPDATE workers
        SET status = 'active', last_heartbeat_at = ?, gitlab_job_id = COALESCE(?, gitlab_job_id),
            gitlab_job_url = COALESCE(?, gitlab_job_url), runner_host = COALESCE(?, runner_host)
        WHERE id = ?
      `).run(now, input.gitlabJobId ?? null, input.gitlabJobUrl ?? null, input.runnerHost ?? null, worker.id);
      worker = db.prepare('SELECT * FROM workers WHERE id = ?').get(worker.id);
    }

    const { run: updatedRun } = recomputeRunAggregates(db, run.id);
    return { run: updatedRun, worker, created };
  });

  return tx();
}

export function claimNextSpec(
  db: DB,
  runId: string,
  workerId: string,
  leaseTimeoutSec = 180,
): ClaimSpecResult {
  const tx = db.transaction(() => {
    const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as any;
    if (!run) {
      throw new Error(`Run not found: ${runId}`);
    }

    const now = nowIso();
    db.prepare(`UPDATE workers SET last_heartbeat_at = ?, status = 'active' WHERE id = ?`).run(now, workerId);

    if (run.status === 'cancelled' || run.status === 'timed_out') {
      db.prepare(`UPDATE workers SET status = 'cancelled', finished_at = COALESCE(finished_at, ?) WHERE id = ?`).run(
        now,
        workerId,
      );
      return { done: true, runStatus: run.status, spec: null, remainingPending: 0, activeClaimed: 0 };
    }

    // Reclaim any expired leases from crashed or preempted GitLab runners
    reclaimStaleLeases(db, runId);

    // Longest Processing Time (LPT) first minimizes tail latency across parallel nodes
    const next = db.prepare(`
      SELECT *
      FROM spec_executions
      WHERE run_id = ? AND status = 'pending'
      ORDER BY estimated_duration_ms DESC, spec_path ASC
      LIMIT 1
    `).get(runId) as any;

    if (!next) {
      const counts = db.prepare(`
        SELECT
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END) AS claimed
        FROM spec_executions WHERE run_id = ?
      `).get(runId) as any;

      const remainingPending = counts.pending ?? 0;
      const activeClaimed = counts.claimed ?? 0;

      db.prepare(`UPDATE workers SET status = ?, finished_at = ? WHERE id = ?`).run(
        activeClaimed === 0 ? 'finished' : 'idle',
        activeClaimed === 0 ? now : null,
        workerId,
      );

      const { run: updatedRun } = recomputeRunAggregates(db, runId);
      return {
        done: true,
        runStatus: updatedRun.status,
        spec: null,
        remainingPending,
        activeClaimed,
      };
    }

    const leaseExpiresAt = addSecondsIso(leaseTimeoutSec);
    const claimAttempt = (next.claim_attempt ?? 0) + 1;

    db.prepare(`
      UPDATE spec_executions
      SET status = 'claimed',
          worker_id = ?,
          claim_attempt = ?,
          lease_expires_at = ?,
          claimed_at = ?,
          started_at = ?
      WHERE id = ?
    `).run(workerId, claimAttempt, leaseExpiresAt, now, now, next.id);

    const counts = db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END) AS claimed
      FROM spec_executions WHERE run_id = ?
    `).get(runId) as any;

    return {
      done: false,
      runStatus: run.status,
      spec: {
        id: next.id,
        specPath: next.spec_path,
        estimatedDurationMs: next.estimated_duration_ms,
        claimAttempt,
        leaseExpiresAt,
      },
      remainingPending: counts.pending ?? 0,
      activeClaimed: counts.claimed ?? 0,
    };
  });

  return tx();
}

export function heartbeatWorker(db: DB, runId: string, workerId: string, leaseTimeoutSec = 180) {
  const now = nowIso();
  const leaseExpiresAt = addSecondsIso(leaseTimeoutSec);

  db.prepare(`
    UPDATE workers
    SET last_heartbeat_at = ?, status = CASE WHEN status = 'stale' THEN 'active' ELSE status END
    WHERE id = ? AND run_id = ?
  `).run(now, workerId, runId);

  const extended = db.prepare(`
    UPDATE spec_executions
    SET lease_expires_at = ?
    WHERE run_id = ? AND worker_id = ? AND status = 'claimed'
  `).run(leaseExpiresAt, runId, workerId);

  const run = db.prepare('SELECT status FROM runs WHERE id = ?').get(runId) as { status: string } | undefined;
  return { ok: true, leaseExpiresAt, extendedSpecs: extended.changes, runStatus: run?.status ?? 'unknown' };
}

export function reportSpecResult(db: DB, input: ReportSpecInput) {
  const tx = db.transaction(() => {
    const spec = input.specExecutionId
      ? (db.prepare('SELECT * FROM spec_executions WHERE id = ? AND run_id = ?').get(
          input.specExecutionId,
          input.runId,
        ) as any)
      : (db.prepare('SELECT * FROM spec_executions WHERE run_id = ? AND spec_path = ?').get(
          input.runId,
          input.specPath,
        ) as any);

    if (!spec) {
      throw new Error(`Spec execution not found for run ${input.runId}`);
    }

    const now = nowIso();
    const tests = input.tests ?? [];

    const totalTests = input.totalTests ?? tests.length;
    const passedTests = input.passedTests ?? tests.filter((t) => t.status === 'passed').length;
    const failedTests = input.failedTests ?? tests.filter((t) => t.status === 'failed').length;
    const flakyTests = input.flakyTests ?? tests.filter((t) => t.status === 'flaky').length;
    const skippedTests = input.skippedTests ?? tests.filter((t) => t.status === 'skipped' || t.status === 'pending').length;

    let derivedStatus = input.status;
    if (failedTests > 0) {
      derivedStatus = 'failed';
    } else if (flakyTests > 0 && derivedStatus === 'passed') {
      derivedStatus = 'flaky';
    }

    const errorSummary =
      input.errorSummary ??
      tests.find((t) => t.status === 'failed' && t.errorMessage)?.errorMessage ??
      null;

    db.prepare(`
      UPDATE spec_executions
      SET status = ?,
          actual_duration_ms = ?,
          lease_expires_at = NULL,
          total_tests = ?,
          passed_tests = ?,
          failed_tests = ?,
          flaky_tests = ?,
          skipped_tests = ?,
          error_summary = ?,
          finished_at = ?,
          started_at = COALESCE(started_at, ?)
      WHERE id = ?
    `).run(
      derivedStatus,
      Math.max(0, Math.round(input.durationMs)),
      totalTests,
      passedTests,
      failedTests,
      flakyTests,
      skippedTests,
      errorSummary,
      now,
      now,
      spec.id,
    );

    if (tests.length > 0) {
      db.prepare('DELETE FROM test_results WHERE spec_execution_id = ?').run(spec.id);
      const insertTest = db.prepare(`
        INSERT INTO test_results (
          id, run_id, project_id, spec_execution_id, spec_path, title, full_title,
          status, duration_ms, attempts, retries, error_message, error_stack, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const test of tests) {
        insertTest.run(
          crypto.randomUUID(),
          input.runId,
          spec.project_id,
          spec.id,
          spec.spec_path,
          test.title,
          test.fullTitle ?? test.title,
          test.status,
          Math.max(0, Math.round(test.durationMs)),
          Math.max(1, test.attempts ?? (test.retries ? test.retries + 1 : 1)),
          Math.max(0, test.retries ?? (test.attempts ? test.attempts - 1 : 0)),
          test.errorMessage ?? null,
          test.errorStack ?? null,
          now,
        );
      }
    }

    const workerId = input.workerId ?? spec.worker_id;
    if (workerId) {
      db.prepare(`
        UPDATE workers
        SET specs_completed = specs_completed + 1,
            last_heartbeat_at = ?
        WHERE id = ?
      `).run(now, workerId);
    }

    const { run, justFinished } = recomputeRunAggregates(db, input.runId);
    const updatedSpec = db.prepare('SELECT * FROM spec_executions WHERE id = ?').get(spec.id);
    return { run, spec: updatedSpec, justFinished };
  });

  return tx();
}

export function cancelRun(db: DB, runId: string) {
  const tx = db.transaction(() => {
    const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as any;
    if (!run) return null;
    if (run.status === 'passed' || run.status === 'failed' || run.status === 'cancelled') {
      return run;
    }
    const now = nowIso();
    db.prepare(`
      UPDATE spec_executions
      SET status = 'skipped', lease_expires_at = NULL, finished_at = ?
      WHERE run_id = ? AND status IN ('pending', 'claimed')
    `).run(now, runId);

    db.prepare(`
      UPDATE workers
      SET status = 'cancelled', finished_at = COALESCE(finished_at, ?)
      WHERE run_id = ? AND status IN ('active', 'idle')
    `).run(now, runId);

    db.prepare(`
      UPDATE runs
      SET status = 'cancelled', finished_at = ?, updated_at = ?
      WHERE id = ?
    `).run(now, now, runId);

    return recomputeRunAggregates(db, runId).run;
  });

  return tx();
}

export function retryFailedSpecs(db: DB, runId: string) {
  const tx = db.transaction(() => {
    const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as any;
    if (!run) return null;

    const now = nowIso();
    const res = db.prepare(`
      UPDATE spec_executions
      SET status = 'pending',
          worker_id = NULL,
          lease_expires_at = NULL,
          error_summary = NULL,
          finished_at = NULL,
          started_at = NULL,
          claimed_at = NULL
      WHERE run_id = ? AND status = 'failed'
    `).run(runId);

    if (res.changes > 0) {
      db.prepare(`
        UPDATE runs
        SET status = 'running', finished_at = NULL, updated_at = ?
        WHERE id = ?
      `).run(now, runId);
    }

    return {
      requeued: res.changes,
      run: recomputeRunAggregates(db, runId).run,
    };
  });

  return tx();
}
