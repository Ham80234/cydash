import crypto from 'node:crypto';
import type { DB } from './index.js';
import type { ArtifactStorage } from '../services/storage.js';

function makeDeterministicRand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function buildFailureScreenshotSvg(specPath: string, testTitle: string, errorMessage: string, pipelineId: string): Buffer {
  const esc = (str: string) =>
    str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const shortError = esc(errorMessage.slice(0, 92));
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="#f3f4f6"/>
  <!-- Browser chrome -->
  <rect width="1280" height="44" fill="#1f2937"/>
  <circle cx="24" cy="22" r="6" fill="#ef4444"/>
  <circle cx="44" cy="22" r="6" fill="#f59e0b"/>
  <circle cx="64" cy="22" r="6" fill="#10b981"/>
  <rect x="96" y="10" width="680" height="24" rx="6" fill="#374151"/>
  <text x="112" y="26" font-family="ui-monospace, monospace" font-size="12" fill="#d1d5db">https://staging.acme.internal/checkout/payment?pipeline=${esc(pipelineId)}</text>
  <!-- Cypress runner sidebar -->
  <rect y="44" width="360" height="676" fill="#111827"/>
  <rect x="16" y="64" width="328" height="36" rx="6" fill="#1f2937"/>
  <text x="30" y="87" font-family="ui-monospace, monospace" font-size="12" font-weight="600" fill="#f9fafb">${esc(specPath)}</text>
  <rect x="16" y="118" width="328" height="128" rx="8" fill="#450a0a" stroke="#dc2626" stroke-width="1.5"/>
  <text x="30" y="146" font-family="system-ui, sans-serif" font-size="13" font-weight="700" fill="#fca5a5">AssertionError · Attempt 2 failed</text>
  <text x="30" y="172" font-family="system-ui, sans-serif" font-size="12" fill="#fecaca">${esc(testTitle.slice(0, 44))}</text>
  <text x="30" y="200" font-family="ui-monospace, monospace" font-size="11" fill="#f87171">${shortError.slice(0, 46)}</text>
  <text x="30" y="220" font-family="ui-monospace, monospace" font-size="11" fill="#f87171">${shortError.slice(46, 92)}</text>
  <!-- Mock app UI snapshot -->
  <rect x="384" y="68" width="872" height="624" rx="10" fill="#ffffff" stroke="#e5e7eb"/>
  <rect x="384" y="68" width="872" height="58" rx="10" fill="#f9fafb"/>
  <text x="416" y="104" font-family="system-ui, sans-serif" font-size="18" font-weight="700" fill="#111827">Acme Storefront · Checkout</text>
  <rect x="1080" y="84" width="144" height="28" rx="6" fill="#e5e7eb"/>
  <text x="1102" y="102" font-family="ui-monospace, monospace" font-size="12" fill="#374151">Order #AC-49201</text>
  <!-- Skeleton lines -->
  <rect x="416" y="158" width="480" height="20" rx="4" fill="#e5e7eb"/>
  <rect x="416" y="196" width="420" height="44" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <rect x="416" y="256" width="420" height="44" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <rect x="416" y="320" width="204" height="44" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <rect x="632" y="320" width="204" height="44" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <!-- Highlighted missing / failing element -->
  <rect x="416" y="396" width="420" height="56" rx="8" fill="#fef2f2" stroke="#dc2626" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="438" y="429" font-family="ui-monospace, monospace" font-size="13" font-weight="600" fill="#b91c1c">[data-cy="submit-order"] — disabled (loading)</text>
  <!-- Order summary card -->
  <rect x="932" y="158" width="292" height="294" rx="8" fill="#f9fafb" stroke="#e5e7eb"/>
  <text x="956" y="192" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="#111827">Order Summary</text>
  <line x1="956" y1="210" x2="1200" y2="210" stroke="#e5e7eb"/>
  <text x="956" y="242" font-family="system-ui, sans-serif" font-size="13" fill="#6b7280">Subtotal</text>
  <text x="1142" y="242" font-family="ui-monospace, monospace" font-size="13" fill="#111827">$148.00</text>
  <text x="956" y="274" font-family="system-ui, sans-serif" font-size="13" fill="#6b7280">Shipping</text>
  <text x="1156" y="274" font-family="ui-monospace, monospace" font-size="13" fill="#111827">$9.00</text>
  <line x1="956" y1="300" x2="1200" y2="300" stroke="#e5e7eb"/>
  <text x="956" y="334" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="#111827">Total</text>
  <text x="1136" y="334" font-family="ui-monospace, monospace" font-size="14" font-weight="700" fill="#111827">$157.00</text>
  <rect x="416" y="510" width="808" height="140" rx="8" fill="#f9fafb" stroke="#e5e7eb"/>
  <text x="440" y="544" font-family="ui-monospace, monospace" font-size="12" fill="#4b5563">CyDash captured failure screenshot · simulated artifact</text>
  <text x="440" y="572" font-family="ui-monospace, monospace" font-size="12" fill="#6b7280">Viewport: 1280x720 · Browser: Chrome 131 · Runner: gitlab-runner-eu-west-2</text>
  <text x="440" y="600" font-family="ui-monospace, monospace" font-size="12" fill="#6b7280">Network: POST /api/v2/payments/intent returned 504 after 5002ms</text>
</svg>`;
  return Buffer.from(svg, 'utf8');
}

interface SpecTemplate {
  path: string;
  baseDurationMs: number;
  tests: Array<{ title: string; flakeProb?: number; failProb?: number; error?: string }>;
}

const STOREFRONT_SPECS: SpecTemplate[] = [
  {
    path: 'cypress/e2e/checkout/card-payment.cy.ts',
    baseDurationMs: 68_000,
    tests: [
      { title: 'completes checkout with saved Visa card', flakeProb: 0.14, error: 'Timed out retrying after 8000ms: Expected [data-cy="submit-order"] to be enabled' },
      { title: 'shows inline validation on expired card' },
      { title: 'handles 3DS challenge redirect', flakeProb: 0.28, error: 'AssertionError: Timed out retrying after 10000ms: expected iframe to be visible' },
      { title: 'displays order confirmation receipt' },
    ],
  },
  {
    path: 'cypress/e2e/checkout/promo-codes.cy.ts',
    baseDurationMs: 42_000,
    tests: [
      { title: 'applies percentage discount promo code' },
      { title: 'rejects expired campaign coupon' },
      { title: 'recalculates tax after removing coupon' },
    ],
  },
  {
    path: 'cypress/e2e/auth/sso-login.cy.ts',
    baseDurationMs: 54_000,
    tests: [
      { title: 'logs in via OIDC callback', flakeProb: 0.22, error: 'CypressError: cy.visit() failed waiting for /auth/callback response' },
      { title: 'refreshes access token transparently' },
      { title: 'redirects unauthenticated user from /account' },
      { title: 'signs out and clears session cookies' },
    ],
  },
  {
    path: 'cypress/e2e/catalog/search-filters.cy.ts',
    baseDurationMs: 49_000,
    tests: [
      { title: 'filters catalog by price range and brand' },
      { title: 'sorts results by newest arrivals' },
      { title: 'preserves query params across reload', flakeProb: 0.1, error: 'AssertionError: expected url to include ?sort=newest' },
      { title: 'shows empty state for unmatched query' },
    ],
  },
  {
    path: 'cypress/e2e/catalog/product-detail.cy.ts',
    baseDurationMs: 36_000,
    tests: [
      { title: 'switches variant swatches and updates SKU' },
      { title: 'opens image gallery lightbox' },
      { title: 'adds selected variant to bag' },
    ],
  },
  {
    path: 'cypress/e2e/cart/bag-drawer.cy.ts',
    baseDurationMs: 31_000,
    tests: [
      { title: 'increments item quantity and updates subtotal' },
      { title: 'removes last item and renders empty state' },
      { title: 'persists cart state after login' },
    ],
  },
  {
    path: 'cypress/e2e/account/order-history.cy.ts',
    baseDurationMs: 28_000,
    tests: [
      { title: 'paginates historical orders' },
      { title: 'downloads invoice PDF link' },
      { title: 'filters orders by fulfillment status' },
    ],
  },
  {
    path: 'cypress/e2e/account/address-book.cy.ts',
    baseDurationMs: 24_000,
    tests: [
      { title: 'adds new default shipping address' },
      { title: 'edits existing billing address' },
      { title: 'deletes secondary address with confirmation' },
    ],
  },
  {
    path: 'cypress/e2e/smoke/navigation.cy.ts',
    baseDurationMs: 18_000,
    tests: [
      { title: 'renders top nav links on desktop' },
      { title: 'opens mobile drawer menu on 390x844' },
    ],
  },
  {
    path: 'cypress/e2e/smoke/localization.cy.ts',
    baseDurationMs: 22_000,
    tests: [
      { title: 'switches currency to EUR and updates prices' },
      { title: 'switches locale copy to French' },
    ],
  },
];

const BRANCHES = [
  { name: 'main', weight: 4, authors: ['Maya Lin', 'Devon Brooks', 'Sora Takahashi'], msgs: ['feat(checkout): streamline 3DS return flow', 'fix(cart): guard null subtotal on empty bag', 'chore(ci): tune cypress parallel node count', 'perf(search): debounce facet filter queries'] },
  { name: 'feat/express-pay', weight: 2, authors: ['Elena Vance'], msgs: ['feat(pay): add Apple Pay button state checks', 'fix(pay): wait for intent token before submit'] },
  { name: 'fix/oidc-refresh-race', weight: 2, authors: ['Marcus Cole'], msgs: ['fix(auth): serialize concurrent token refresh', 'test(auth): cover expired refresh token retry'] },
  { name: 'feat/multi-currency', weight: 1, authors: ['Priya Patel'], msgs: ['feat(i18n): format JPY zero-decimal totals'] },
];

export async function seedDemoData(db: DB, storage: ArtifactStorage) {
  const rand = makeDeterministicRand(42026);
  const nowMs = Date.now();

  const insertProject = db.prepare(`
    INSERT INTO projects (
      id, slug, name, description, record_key, default_branch,
      gitlab_url, gitlab_project_id, gitlab_project_path,
      post_commit_status, post_mr_comment, max_retries, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 2, ?, ?)
  `);

  const p1Id = 'proj-storefront-web';
  const p2Id = 'proj-admin-console';
  const created = new Date(nowMs - 14 * 86400 * 1000).toISOString();

  insertProject.run(
    p1Id,
    'storefront-web',
    'Storefront Web',
    'Customer e-commerce app tested in 4x parallel GitLab CI jobs.',
    'cy_storefront_demo_key_9a82f1b4c3d7',
    'main',
    'https://gitlab.example.com',
    '1042',
    'acme/storefront-web',
    created,
    created,
  );

  insertProject.run(
    p2Id,
    'admin-console',
    'Admin Console',
    'Internal operations dashboard running nightly and MR Cypress suites.',
    'cy_admin_demo_key_4e71a0c2f8b5',
    'main',
    'https://gitlab.example.com',
    '1088',
    'acme/admin-console',
    created,
    created,
  );

  const insertRun = db.prepare(`
    INSERT INTO runs (
      id, project_id, ci_build_id, status, branch, commit_sha, commit_message, commit_author,
      pipeline_id, pipeline_url, merge_request_iid, merge_request_url,
      parallel_total, group_name, browser, cypress_version,
      total_specs, completed_specs, passed_specs, failed_specs, flaky_specs, skipped_specs,
      total_tests, passed_tests, failed_tests, flaky_tests, skipped_tests,
      duration_ms, cumulative_spec_ms, created_at, started_at, finished_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertWorker = db.prepare(`
    INSERT INTO workers (
      id, run_id, worker_name, node_index, node_total, gitlab_job_id, gitlab_job_url,
      runner_host, status, last_heartbeat_at, started_at, finished_at, specs_completed
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSpec = db.prepare(`
    INSERT INTO spec_executions (
      id, run_id, project_id, spec_path, status, estimated_duration_ms, actual_duration_ms,
      worker_id, claim_attempt, max_retries, total_tests, passed_tests, failed_tests, flaky_tests, skipped_tests,
      error_summary, claimed_at, started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 2, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTest = db.prepare(`
    INSERT INTO test_results (
      id, run_id, project_id, spec_execution_id, spec_path, title, full_title,
      status, duration_ms, attempts, retries, error_message, error_stack, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertArtifact = db.prepare(`
    INSERT INTO artifacts (
      id, run_id, project_id, spec_execution_id, spec_path, test_title,
      kind, file_name, mime_type, size_bytes, storage_driver, storage_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const totalHistoricalRuns = 16;
  for (let i = 0; i < totalHistoricalRuns; i++) {
    const projectId = i % 4 === 3 ? p2Id : p1Id;
    const projectPath = projectId === p1Id ? 'acme/storefront-web' : 'acme/admin-console';
    const parallelTotal = projectId === p1Id ? 4 : 3;
    const isLatestActive = i === totalHistoricalRuns - 1;
    const ageHours = isLatestActive ? 0.03 : (totalHistoricalRuns - 1 - i) * 19 + rand() * 5;
    const startMs = nowMs - ageHours * 3600 * 1000;
    const pipelineId = String(84120 + i * 7);
    const branchObj = i % 2 === 0 ? BRANCHES[0] : BRANCHES[Math.floor(rand() * BRANCHES.length)];
    const commitSha = crypto.createHash('sha1').update(`${pipelineId}-${i}`).digest('hex');
    const commitMsg = branchObj.msgs[Math.floor(rand() * branchObj.msgs.length)];
    const commitAuthor = branchObj.authors[Math.floor(rand() * branchObj.authors.length)];
    const mrIid = branchObj.name === 'main' ? null : String(210 + i);
    const runId = `run-${pipelineId}`;

    // Insert run placeholder first for FK
    const sortedSpecs = [...STOREFRONT_SPECS].sort((a, b) => b.baseDurationMs - a.baseDurationMs);
    const forceFailure = !isLatestActive && (i === 5 || i === 11 || i === 14);
    insertRun.run(
      runId,
      projectId,
      pipelineId,
      isLatestActive ? 'running' : 'passed',
      branchObj.name,
      commitSha,
      commitMsg,
      commitAuthor,
      pipelineId,
      `https://gitlab.example.com/${projectPath}/-/pipelines/${pipelineId}`,
      mrIid,
      mrIid ? `https://gitlab.example.com/${projectPath}/-/merge_requests/${mrIid}` : null,
      parallelTotal,
      projectId === p1Id ? 'e2e' : 'admin-e2e',
      'chrome',
      '13.16.0',
      sortedSpecs.length,
      0, 0, 0, 0, 0,
      0, 0, 0, 0, 0,
      0, 0,
      new Date(startMs).toISOString(),
      new Date(startMs).toISOString(),
      null,
      new Date(startMs).toISOString(),
    );

    // Create workers
    const workerIds: string[] = [];
    const workerEndOffset: number[] = [];
    const workerCounts: number[] = [];
    for (let n = 0; n < parallelTotal; n++) {
      const wId = `${runId}-w${n + 1}`;
      workerIds.push(wId);
      workerEndOffset.push(0);
      workerCounts.push(0);
      const jobId = String(910000 + i * 10 + n + 1);
      insertWorker.run(
        wId,
        runId,
        `cypress-e2e ${n + 1}/${parallelTotal}`,
        n + 1,
        parallelTotal,
        jobId,
        `https://gitlab.example.com/${projectPath}/-/jobs/${jobId}`,
        `gitlab-runner-eu-0${(n % 3) + 1}`,
        isLatestActive ? 'active' : 'finished',
        new Date(startMs + 1000).toISOString(),
        new Date(startMs).toISOString(),
        isLatestActive ? null : new Date(startMs + 1000).toISOString(),
        0,
      );
    }

    // LPT schedule specs across workers
    let passedSpecs = 0;
    let failedSpecs = 0;
    let flakySpecs = 0;
    let completedSpecs = 0;
    let totalTests = 0;
    let passedTests = 0;
    let failedTests = 0;
    let flakyTests = 0;
    let cumulativeSpecMs = 0;

    for (let sIdx = 0; sIdx < sortedSpecs.length; sIdx++) {
      const tmpl = sortedSpecs[sIdx];
      const specExecId = `${runId}-s${sIdx}`;

      // Pick least-loaded worker
      let minWorkerIdx = 0;
      for (let n = 1; n < parallelTotal; n++) {
        if (workerEndOffset[n] < workerEndOffset[minWorkerIdx]) minWorkerIdx = n;
      }

      const activeState = isLatestActive
        ? sIdx < 4
          ? 'done'
          : sIdx < 7
            ? 'claimed'
            : 'pending'
        : 'done';

      const jitter = 0.86 + rand() * 0.34;
      const actualDuration = Math.round(tmpl.baseDurationMs * jitter);
      const specStartMs = startMs + workerEndOffset[minWorkerIdx];
      const specFinishMs = specStartMs + actualDuration;

      if (activeState === 'pending') {
        insertSpec.run(
          specExecId,
          runId,
          projectId,
          tmpl.path,
          'pending',
          tmpl.baseDurationMs,
          null,
          null,
          0,
          0, 0, 0, 0, 0,
          null,
          null,
          null,
          null,
        );
        continue;
      }

      if (activeState === 'claimed') {
        insertSpec.run(
          specExecId,
          runId,
          projectId,
          tmpl.path,
          'claimed',
          tmpl.baseDurationMs,
          null,
          workerIds[minWorkerIdx],
          1,
          0, 0, 0, 0, 0,
          null,
          new Date(specStartMs).toISOString(),
          new Date(specStartMs).toISOString(),
          null,
        );
        workerEndOffset[minWorkerIdx] += actualDuration * 0.5;
        continue;
      }

      // Completed spec
      workerEndOffset[minWorkerIdx] += actualDuration + Math.round(1200 + rand() * 1800);
      workerCounts[minWorkerIdx] += 1;
      cumulativeSpecMs += actualDuration;
      completedSpecs += 1;

      let specFailed = 0;
      let specFlaky = 0;
      let specPassed = 0;
      let firstError: string | null = null;

      const pendingTests: Array<Parameters<typeof insertTest.run>> = [];
      for (let tIdx = 0; tIdx < tmpl.tests.length; tIdx++) {
        const t = tmpl.tests[tIdx];
        const testDur = Math.round(actualDuration / tmpl.tests.length);
        let tStatus: 'passed' | 'failed' | 'flaky' = 'passed';
        let attempts = 1;
        let retries = 0;
        let errMsg: string | null = null;
        let errStack: string | null = null;

        if (forceFailure && sIdx === 0 && tIdx === 0) {
          tStatus = 'failed';
          attempts = 3;
          retries = 2;
          errMsg = t.error ?? 'AssertionError: Timed out retrying after 8000ms: expected element to be visible';
          errStack = `${errMsg}\n    at Context.eval (webpack:///${tmpl.path}:42:18)\n    at runnable.fn (https://staging.acme.internal/__cypress/runner/cypress_runner.js:14122:22)`;
          firstError = errMsg;
        } else if (forceFailure && i === 14 && sIdx === 2 && tIdx === 0) {
          tStatus = 'failed';
          attempts = 3;
          retries = 2;
          errMsg = t.error ?? 'CypressError: cy.visit() failed waiting for /auth/callback response';
          errStack = `${errMsg}\n    at Context.eval (webpack:///${tmpl.path}:27:12)`;
          firstError = errMsg;
        } else if (t.flakeProb && rand() < t.flakeProb) {
          tStatus = 'flaky';
          attempts = 2;
          retries = 1;
          errMsg = t.error ?? 'Transient timeout resolved on retry #1';
        }

        if (tStatus === 'failed') specFailed += 1;
        else if (tStatus === 'flaky') specFlaky += 1;
        else specPassed += 1;

        totalTests += 1;
        pendingTests.push([
          `${specExecId}-t${tIdx}`,
          runId,
          projectId,
          specExecId,
          tmpl.path,
          t.title,
          `${tmpl.path.split('/').pop()?.replace('.cy.ts', '')} > ${t.title}`,
          tStatus,
          testDur,
          attempts,
          retries,
          errMsg,
          errStack,
          new Date(specFinishMs).toISOString(),
        ]);
      }

      const specStatus: 'passed' | 'failed' | 'flaky' =
        specFailed > 0 ? 'failed' : specFlaky > 0 ? 'flaky' : 'passed';
      if (specStatus === 'failed') failedSpecs += 1;
      else if (specStatus === 'flaky') flakySpecs += 1;
      else passedSpecs += 1;

      passedTests += specPassed;
      failedTests += specFailed;
      flakyTests += specFlaky;

      insertSpec.run(
        specExecId,
        runId,
        projectId,
        tmpl.path,
        specStatus,
        tmpl.baseDurationMs,
        actualDuration,
        workerIds[minWorkerIdx],
        specFailed > 0 ? 3 : specFlaky > 0 ? 2 : 1,
        tmpl.tests.length,
        specPassed,
        specFailed,
        specFlaky,
        0,
        firstError,
        new Date(specStartMs).toISOString(),
        new Date(specStartMs).toISOString(),
        new Date(specFinishMs).toISOString(),
      );

      for (const testArgs of pendingTests) {
        insertTest.run(...testArgs);
      }

      // Attach a real SVG screenshot artifact for failed specs
      if (specStatus === 'failed' && firstError) {
        const artifactId = `${specExecId}-shot`;
        const fileName = `${pathBaseName(tmpl.path)}--failed.svg`;
        const svgBuf = buildFailureScreenshotSvg(tmpl.path, tmpl.tests[0].title, firstError, pipelineId);
        const stored = await storage.put(`${projectId}/${runId}/${artifactId}-${fileName}`, svgBuf, 'image/svg+xml');
        insertArtifact.run(
          artifactId,
          runId,
          projectId,
          specExecId,
          tmpl.path,
          tmpl.tests[0].title,
          'screenshot',
          fileName,
          'image/svg+xml',
          stored.sizeBytes,
          stored.driver,
          stored.key,
          new Date(specFinishMs).toISOString(),
        );
      }
    }

    const wallDuration = Math.max(...workerEndOffset);
    const finishIso = isLatestActive ? null : new Date(startMs + wallDuration).toISOString();
    const finalStatus = isLatestActive ? 'running' : failedSpecs > 0 ? 'failed' : 'passed';

    for (let n = 0; n < parallelTotal; n++) {
      db.prepare('UPDATE workers SET specs_completed = ?, finished_at = ?, last_heartbeat_at = ? WHERE id = ?').run(
        workerCounts[n],
        isLatestActive ? null : new Date(startMs + workerEndOffset[n]).toISOString(),
        new Date(isLatestActive ? nowMs - 8000 : startMs + workerEndOffset[n]).toISOString(),
        workerIds[n],
      );
    }

    db.prepare(`
      UPDATE runs SET
        status = ?,
        completed_specs = ?,
        passed_specs = ?,
        failed_specs = ?,
        flaky_specs = ?,
        total_tests = ?,
        passed_tests = ?,
        failed_tests = ?,
        flaky_tests = ?,
        duration_ms = ?,
        cumulative_spec_ms = ?,
        finished_at = ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      finalStatus,
      completedSpecs,
      passedSpecs,
      failedSpecs,
      flakySpecs,
      totalTests,
      passedTests,
      failedTests,
      flakyTests,
      Math.round(wallDuration),
      Math.round(cumulativeSpecMs),
      finishIso,
      finishIso ?? new Date(nowMs).toISOString(),
      runId,
    );
  }

  // Seed recent GitLab webhook events
  const insertWebhook = db.prepare(`
    INSERT INTO webhook_events (id, project_id, source, event_type, status, summary, payload_json, created_at)
    VALUES (?, ?, 'gitlab', ?, ?, ?, ?, ?)
  `);
  insertWebhook.run(
    crypto.randomUUID(),
    p1Id,
    'pipeline',
    'processed',
    'Pipeline #84225 status → running',
    JSON.stringify({ object_kind: 'pipeline', object_attributes: { id: 84225, status: 'running' } }),
    new Date(nowMs - 110_000).toISOString(),
  );
  insertWebhook.run(
    crypto.randomUUID(),
    p1Id,
    'build',
    'processed',
    'Job cypress-e2e 3/4 (#910143) → failed (released claimed specs for sibling workers)',
    JSON.stringify({ object_kind: 'build', build_id: 910143, build_status: 'failed' }),
    new Date(nowMs - 3600_000 * 6).toISOString(),
  );
  insertWebhook.run(
    crypto.randomUUID(),
    p1Id,
    'pipeline',
    'processed',
    'Pipeline #84197 status → canceled (cancelled 1 active run)',
    JSON.stringify({ object_kind: 'pipeline', object_attributes: { id: 84197, status: 'canceled' } }),
    new Date(nowMs - 3600_000 * 28).toISOString(),
  );
}

function pathBaseName(p: string): string {
  return p.split('/').pop()?.replace(/\.cy\.ts$/, '') ?? 'spec';
}
