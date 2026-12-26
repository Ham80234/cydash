import type { DB } from '../db/index.js';

export function getOverviewAnalytics(db: DB, projectId?: string, days = 14) {
  const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const whereProject = projectId ? 'AND project_id = ?' : '';
  const params = projectId ? [since, projectId] : [since];

  const kpis = db.prepare(`
    SELECT
      COUNT(*) AS total_runs,
      SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END) AS passed_runs,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_runs,
      SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running_runs,
      COALESCE(AVG(CASE WHEN status IN ('passed', 'failed') AND duration_ms > 0 THEN duration_ms END), 0) AS avg_duration_ms,
      COALESCE(SUM(cumulative_spec_ms), 0) AS total_spec_ms,
      COALESCE(SUM(duration_ms), 0) AS total_wall_ms,
      COALESCE(SUM(total_tests), 0) AS total_tests,
      COALESCE(SUM(flaky_tests), 0) AS flaky_tests,
      COALESCE(SUM(failed_tests), 0) AS failed_tests
    FROM runs
    WHERE created_at >= ? ${whereProject}
  `).get(...params) as any;

  const finishedRuns = (kpis.passed_runs ?? 0) + (kpis.failed_runs ?? 0);
  const passRate = finishedRuns > 0 ? Math.round(((kpis.passed_runs ?? 0) / finishedRuns) * 1000) / 10 : 0;
  const flakyRate = kpis.total_tests > 0 ? Math.round(((kpis.flaky_tests ?? 0) / kpis.total_tests) * 1000) / 10 : 0;
  const avgParallelSpeedup =
    kpis.total_wall_ms > 0 ? Math.round((kpis.total_spec_ms / kpis.total_wall_ms) * 10) / 10 : 1;

  // Daily trend buckets
  const trendRows = db.prepare(`
    SELECT
      substr(created_at, 1, 10) AS day,
      COUNT(*) AS total_runs,
      SUM(CASE WHEN status = 'passed' THEN 1 ELSE 0 END) AS passed_runs,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_runs,
      COALESCE(AVG(CASE WHEN status IN ('passed', 'failed') AND duration_ms > 0 THEN duration_ms END), 0) AS avg_duration_ms,
      COALESCE(SUM(flaky_tests), 0) AS flaky_tests,
      COALESCE(SUM(total_tests), 0) AS total_tests
    FROM runs
    WHERE created_at >= ? ${whereProject}
    GROUP BY day
    ORDER BY day ASC
  `).all(...params) as Array<any>;

  const trends = trendRows.map((row) => {
    const done = (row.passed_runs ?? 0) + (row.failed_runs ?? 0);
    return {
      day: row.day,
      totalRuns: row.total_runs,
      passedRuns: row.passed_runs,
      failedRuns: row.failed_runs,
      passRate: done > 0 ? Math.round((row.passed_runs / done) * 1000) / 10 : 100,
      avgDurationMs: Math.round(row.avg_duration_ms ?? 0),
      flakyTests: row.flaky_tests ?? 0,
      totalTests: row.total_tests ?? 0,
    };
  });

  // Active parallel runs
  const activeRuns = db.prepare(`
    SELECT r.*, p.name AS project_name, p.slug AS project_slug,
      (SELECT COUNT(*) FROM workers w WHERE w.run_id = r.id AND w.status IN ('active', 'idle')) AS active_workers
    FROM runs r
    JOIN projects p ON p.id = r.project_id
    WHERE r.status = 'running' ${projectId ? 'AND r.project_id = ?' : ''}
    ORDER BY r.started_at DESC
    LIMIT 6
  `).all(...(projectId ? [projectId] : []));

  // Recent runs
  const recentRuns = db.prepare(`
    SELECT r.*, p.name AS project_name, p.slug AS project_slug
    FROM runs r
    JOIN projects p ON p.id = r.project_id
    ${projectId ? 'WHERE r.project_id = ?' : ''}
    ORDER BY r.created_at DESC
    LIMIT 10
  `).all(...(projectId ? [projectId] : []));

  const flakyTests = getFlakyTests(db, projectId, days, 6);

  return {
    days,
    kpis: {
      totalRuns: kpis.total_runs ?? 0,
      passedRuns: kpis.passed_runs ?? 0,
      failedRuns: kpis.failed_runs ?? 0,
      runningRuns: kpis.running_runs ?? 0,
      passRate,
      flakyRate,
      flakyTestsCount: kpis.flaky_tests ?? 0,
      totalTests: kpis.total_tests ?? 0,
      avgDurationMs: Math.round(kpis.avg_duration_ms ?? 0),
      avgParallelSpeedup,
      timeSavedMs: Math.max(0, Math.round((kpis.total_spec_ms ?? 0) - (kpis.total_wall_ms ?? 0))),
    },
    trends,
    activeRuns,
    recentRuns,
    topFlakyTests: flakyTests,
  };
}

export function getFlakyTests(db: DB, projectId?: string, days = 30, limit = 50) {
  const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const whereProject = projectId ? 'AND tr.project_id = ?' : '';
  const params = projectId ? [since, projectId, limit] : [since, limit];

  const rows = db.prepare(`
    SELECT
      tr.project_id,
      p.name AS project_name,
      tr.spec_path,
      tr.title,
      tr.full_title,
      COUNT(*) AS total_executions,
      SUM(CASE WHEN tr.status = 'flaky' THEN 1 ELSE 0 END) AS flaky_count,
      SUM(CASE WHEN tr.status = 'failed' THEN 1 ELSE 0 END) AS fail_count,
      SUM(CASE WHEN tr.status = 'passed' THEN 1 ELSE 0 END) AS pass_count,
      SUM(tr.retries) AS total_retries,
      AVG(tr.duration_ms) AS avg_duration_ms,
      MAX(tr.created_at) AS last_seen_at
    FROM test_results tr
    JOIN projects p ON p.id = tr.project_id
    WHERE tr.created_at >= ? ${whereProject}
    GROUP BY tr.project_id, tr.spec_path, tr.full_title
    HAVING flaky_count > 0 OR total_retries > 0 OR (fail_count > 0 AND pass_count > 0)
    ORDER BY
      (CAST(flaky_count AS REAL) * 3 + CAST(total_retries AS REAL) * 1.5 + CASE WHEN fail_count > 0 AND pass_count > 0 THEN 2 ELSE 0 END) DESC,
      last_seen_at DESC
    LIMIT ?
  `).all(...params) as Array<any>;

  const historyStmt = db.prepare(`
    SELECT status, retries, duration_ms, run_id, created_at
    FROM test_results
    WHERE project_id = ? AND spec_path = ? AND full_title = ?
    ORDER BY created_at DESC
    LIMIT 12
  `);

  const latestErrorStmt = db.prepare(`
    SELECT error_message
    FROM test_results
    WHERE project_id = ? AND spec_path = ? AND full_title = ? AND error_message IS NOT NULL AND error_message != ''
    ORDER BY created_at DESC
    LIMIT 1
  `);

  return rows.map((row) => {
    const history = (historyStmt.all(row.project_id, row.spec_path, row.full_title) as Array<any>).reverse();
    const latestError = latestErrorStmt.get(row.project_id, row.spec_path, row.full_title) as
      | { error_message: string }
      | undefined;
    const flakyScore = Math.min(
      100,
      Math.round(
        ((row.flaky_count * 1.0 + Math.min(row.fail_count, row.pass_count) * 0.6) / Math.max(1, row.total_executions)) *
          100,
      ),
    );
    return {
      projectId: row.project_id,
      projectName: row.project_name,
      specPath: row.spec_path,
      title: row.title,
      fullTitle: row.full_title,
      totalExecutions: row.total_executions,
      flakyCount: row.flaky_count,
      failCount: row.fail_count,
      passCount: row.pass_count,
      totalRetries: row.total_retries ?? 0,
      flakyScore,
      avgDurationMs: Math.round(row.avg_duration_ms ?? 0),
      lastSeenAt: row.last_seen_at,
      latestError: latestError?.error_message ?? null,
      recentHistory: history.map((h) => ({
        status: h.status,
        retries: h.retries,
        durationMs: h.duration_ms,
        runId: h.run_id,
        createdAt: h.created_at,
      })),
    };
  });
}

export function getSpecAnalytics(db: DB, projectId?: string, days = 30) {
  const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const whereProject = projectId ? 'AND se.project_id = ?' : '';
  const params = projectId ? [since, projectId] : [since];

  const rows = db.prepare(`
    SELECT
      se.project_id,
      p.name AS project_name,
      se.spec_path,
      COUNT(*) AS run_count,
      SUM(CASE WHEN se.status = 'passed' THEN 1 ELSE 0 END) AS pass_count,
      SUM(CASE WHEN se.status = 'failed' THEN 1 ELSE 0 END) AS fail_count,
      SUM(CASE WHEN se.status = 'flaky' THEN 1 ELSE 0 END) AS flaky_count,
      AVG(se.actual_duration_ms) AS avg_duration_ms,
      MIN(se.actual_duration_ms) AS min_duration_ms,
      MAX(se.actual_duration_ms) AS max_duration_ms,
      AVG(se.estimated_duration_ms) AS last_estimated_ms,
      MAX(se.finished_at) AS last_finished_at
    FROM spec_executions se
    JOIN projects p ON p.id = se.project_id
    WHERE se.finished_at IS NOT NULL AND se.finished_at >= ? AND se.actual_duration_ms IS NOT NULL ${whereProject}
    GROUP BY se.project_id, se.spec_path
    ORDER BY avg_duration_ms DESC
  `).all(...params) as Array<any>;

  const recentDurationsStmt = db.prepare(`
    SELECT actual_duration_ms, status, finished_at, run_id
    FROM spec_executions
    WHERE project_id = ? AND spec_path = ? AND actual_duration_ms IS NOT NULL
    ORDER BY finished_at DESC
    LIMIT 10
  `);

  return rows.map((row) => {
    const recent = (recentDurationsStmt.all(row.project_id, row.spec_path) as Array<any>).reverse();
    const avg = Math.round(row.avg_duration_ms ?? 0);
    const min = Math.round(row.min_duration_ms ?? 0);
    const max = Math.round(row.max_duration_ms ?? 0);
    const passRate = row.run_count > 0 ? Math.round(((row.pass_count + row.flaky_count) / row.run_count) * 1000) / 10 : 100;
    const totalFlakyRatio = row.run_count > 0 ? Math.round((row.flaky_count / row.run_count) * 1000) / 10 : 0;

    return {
      projectId: row.project_id,
      projectName: row.project_name,
      specPath: row.spec_path,
      runCount: row.run_count,
      passCount: row.pass_count,
      failCount: row.fail_count,
      flakyCount: row.flaky_count,
      passRate,
      flakyRate: totalFlakyRatio,
      avgDurationMs: avg,
      minDurationMs: min,
      maxDurationMs: max,
      estimatedDurationMs: Math.round(row.last_estimated_ms ?? avg),
      lastFinishedAt: row.last_finished_at,
      history: recent.map((h) => ({
        durationMs: h.actual_duration_ms,
        status: h.status,
        finishedAt: h.finished_at,
        runId: h.run_id,
      })),
    };
  });
}

export function computeParallelBalance(specs: Array<any>, workers: Array<any>) {
  const byWorker = new Map<string, number>();
  for (const w of workers) {
    byWorker.set(w.id, 0);
  }
  for (const s of specs) {
    if (s.worker_id && s.actual_duration_ms) {
      byWorker.set(s.worker_id, (byWorker.get(s.worker_id) ?? 0) + s.actual_duration_ms);
    }
  }
  const totals = Array.from(byWorker.values()).filter((v) => v > 0);
  if (totals.length === 0) {
    return { balanceScore: 100, makespanMs: 0, cumulativeMs: 0, speedup: 1, workerCount: workers.length };
  }
  const makespanMs = Math.max(...totals);
  const cumulativeMs = totals.reduce((a, b) => a + b, 0);
  const idealMs = cumulativeMs / totals.length;
  const balanceScore = makespanMs > 0 ? Math.round((idealMs / makespanMs) * 100) : 100;
  const speedup = makespanMs > 0 ? Math.round((cumulativeMs / makespanMs) * 10) / 10 : 1;

  return { balanceScore, makespanMs, cumulativeMs, speedup, workerCount: workers.length };
}
