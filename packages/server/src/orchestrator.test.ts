import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase, type DB } from './db/index.js';
import { reclaimStaleLeases } from './services/orchestrator.js';

describe('CyDash Orchestrator & API', () => {
  let tmpDir: string;
  let db: DB;
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let recordKey: string;
  let projectId: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cydash-test-'));
    db = createDatabase(':memory:');
    const config = loadConfig({
      nodeEnv: 'test',
      dbPath: ':memory:',
      artifactsDir: path.join(tmpDir, 'artifacts'),
      seedDemoData: false,
      webDistDir: path.join(tmpDir, 'no-dist'),
    });
    const built = await buildApp({ config, db });
    app = built.app;

    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'Checkout App',
        gitlabProjectId: '777',
        gitlabProjectPath: 'acme/checkout',
      },
    });
    expect(projRes.statusCode).toBe(201);
    const body = projRes.json();
    projectId = body.project.id;
    recordKey = body.project.recordKey;
  });

  afterEach(async () => {
    await app.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers parallel GitLab CI workers into one run and dispatches specs longest-first (LPT)', async () => {
    const specs = ['cypress/e2e/fast.cy.ts', 'cypress/e2e/slow.cy.ts', 'cypress/e2e/medium.cy.ts'];

    // Seed historical run timings so LPT estimates are distinct
    const histRes = await app.inject({
      method: 'POST',
      url: '/api/runs/register',
      payload: { recordKey, ciBuildId: 'hist-1', pipelineId: '100', specs, workerName: 'seed-1' },
    });
    const histRun = histRes.json().run;
    const histWorker = histRes.json().worker;

    await app.inject({
      method: 'POST',
      url: `/api/runs/${histRun.id}/specs/report`,
      payload: { specPath: 'cypress/e2e/fast.cy.ts', workerId: histWorker.id, status: 'passed', durationMs: 5000 },
    });
    await app.inject({
      method: 'POST',
      url: `/api/runs/${histRun.id}/specs/report`,
      payload: { specPath: 'cypress/e2e/medium.cy.ts', workerId: histWorker.id, status: 'passed', durationMs: 25000 },
    });
    await app.inject({
      method: 'POST',
      url: `/api/runs/${histRun.id}/specs/report`,
      payload: { specPath: 'cypress/e2e/slow.cy.ts', workerId: histWorker.id, status: 'passed', durationMs: 90000 },
    });

    // Two parallel GitLab jobs join the same pipeline run
    const w1Res = await app.inject({
      method: 'POST',
      url: '/api/runs/register',
      payload: {
        recordKey,
        ciBuildId: 'pipe-200',
        pipelineId: '200',
        parallelTotal: 2,
        specs,
        workerName: 'e2e 1/2',
        nodeIndex: 1,
        nodeTotal: 2,
        gitlabJobId: '5001',
      },
    });
    expect(w1Res.statusCode).toBe(201);
    const runId = w1Res.json().run.id;
    const worker1Id = w1Res.json().worker.id;

    const w2Res = await app.inject({
      method: 'POST',
      url: '/api/runs/register',
      payload: {
        recordKey,
        ciBuildId: 'pipe-200',
        pipelineId: '200',
        parallelTotal: 2,
        specs,
        workerName: 'e2e 2/2',
        nodeIndex: 2,
        nodeTotal: 2,
        gitlabJobId: '5002',
      },
    });
    expect(w2Res.statusCode).toBe(200);
    expect(w2Res.json().run.id).toBe(runId);
    const worker2Id = w2Res.json().worker.id;

    // Claim sequence must be slow -> medium -> fast
    const c1 = (await app.inject({ method: 'POST', url: `/api/runs/${runId}/claim`, payload: { workerId: worker1Id } })).json();
    const c2 = (await app.inject({ method: 'POST', url: `/api/runs/${runId}/claim`, payload: { workerId: worker2Id } })).json();
    const c3 = (await app.inject({ method: 'POST', url: `/api/runs/${runId}/claim`, payload: { workerId: worker2Id } })).json();
    const c4 = (await app.inject({ method: 'POST', url: `/api/runs/${runId}/claim`, payload: { workerId: worker2Id } })).json();

    expect(c1.spec.specPath).toBe('cypress/e2e/slow.cy.ts');
    expect(c2.spec.specPath).toBe('cypress/e2e/medium.cy.ts');
    expect(c3.spec.specPath).toBe('cypress/e2e/fast.cy.ts');
    expect(c4.done).toBe(true);
    expect(c4.spec).toBeNull();

    // Report results including a flaky test
    await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/specs/report`,
      payload: {
        specExecutionId: c1.spec.id,
        workerId: worker1Id,
        status: 'passed',
        durationMs: 88000,
        tests: [{ title: 'completes checkout', status: 'flaky', durationMs: 88000, attempts: 2, retries: 1 }],
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/specs/report`,
      payload: { specExecutionId: c2.spec.id, workerId: worker2Id, status: 'passed', durationMs: 24000 },
    });
    const lastReport = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/specs/report`,
      payload: { specExecutionId: c3.spec.id, workerId: worker2Id, status: 'passed', durationMs: 4900 },
    });

    expect(lastReport.json().justFinished).toBe(true);
    expect(lastReport.json().run.status).toBe('passed');
    expect(lastReport.json().run.flaky_specs).toBe(1);

    // Flaky leaderboard must surface the retried test
    const flakyRes = await app.inject({ method: 'GET', url: `/api/analytics/flaky?projectId=${projectId}` });
    expect(flakyRes.json().flakyTests).toHaveLength(1);
    expect(flakyRes.json().flakyTests[0].title).toBe('completes checkout');
  });

  it('reclaims expired leases and cancels runs on GitLab pipeline webhook', async () => {
    const reg = (
      await app.inject({
        method: 'POST',
        url: '/api/runs/register',
        payload: {
          recordKey,
          ciBuildId: 'pipe-300',
          pipelineId: '300',
          specs: ['cypress/e2e/checkout.cy.ts'],
          workerName: 'e2e 1/1',
          gitlabJobId: '8888',
        },
      })
    ).json();

    const claim = (
      await app.inject({
        method: 'POST',
        url: `/api/runs/${reg.run.id}/claim`,
        payload: { workerId: reg.worker.id },
      })
    ).json();
    expect(claim.spec.specPath).toBe('cypress/e2e/checkout.cy.ts');

    // Force lease expiration in SQLite
    db.prepare(`UPDATE spec_executions SET lease_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(
      claim.spec.id,
    );
    const reclaimed = reclaimStaleLeases(db, reg.run.id);
    expect(reclaimed).toBe(1);

    const specRow = db.prepare('SELECT status FROM spec_executions WHERE id = ?').get(claim.spec.id) as any;
    expect(specRow.status).toBe('pending');

    // GitLab webhook pipeline cancel cancels active run
    const whRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/gitlab',
      headers: { 'x-gitlab-event': 'Pipeline Hook' },
      payload: {
        object_kind: 'pipeline',
        object_attributes: { id: 300, status: 'canceled' },
        project: { id: 777, path_with_namespace: 'acme/checkout' },
      },
    });
    expect(whRes.statusCode).toBe(200);
    expect(whRes.json().status).toBe('processed');

    const runDetail = (await app.inject({ method: 'GET', url: `/api/runs/${reg.run.id}` })).json();
    expect(runDetail.run.status).toBe('cancelled');
  });
});
