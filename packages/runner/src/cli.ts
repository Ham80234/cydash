#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { CyDashClient, detectGitLabEnv } from './client.js';

interface CliArgs {
  api: string;
  key?: string;
  project?: string;
  group: string;
  browser: string;
  specDir: string;
  specs?: string[];
  configFile?: string;
  dryRun: boolean;
  heartbeatSec: number;
  leaseSec: number;
  cypressBin: string;
}

function parseArgs(argv: string[]): CliArgs {
  const get = (flag: string) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
  };
  const specsArg = get('--specs');
  return {
    api: get('--api') || process.env.CYDASH_API_URL || 'http://localhost:4000',
    key: get('--key') || process.env.CYDASH_RECORD_KEY,
    project: get('--project') || process.env.CYDASH_PROJECT_SLUG,
    group: get('--group') || process.env.CYDASH_GROUP || 'e2e',
    browser: get('--browser') || process.env.CYDASH_BROWSER || 'chrome',
    specDir: get('--spec-dir') || 'cypress/e2e',
    specs: specsArg ? specsArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    configFile: get('--config-file'),
    dryRun: argv.includes('--dry-run'),
    heartbeatSec: Number(get('--heartbeat-sec') || 30),
    leaseSec: Number(get('--lease-sec') || 180),
    cypressBin: get('--cypress-bin') || 'npx',
  };
}

function discoverSpecFiles(rootDir: string, currentDir = rootDir, found: string[] = []): string[] {
  if (!fs.existsSync(currentDir)) return found;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      discoverSpecFiles(rootDir, full, found);
    } else if (/\.cy\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      found.push(path.relative(process.cwd(), full).replace(/\\/g, '/'));
    }
  }
  return found.sort();
}

function findNewFiles(dir: string, sinceMs: number, extensions: string[]): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        if (extensions.includes(ext)) {
          const stat = fs.statSync(full);
          if (stat.mtimeMs >= sinceMs - 1000) {
            results.push(full);
          }
        }
      }
    }
  };
  walk(dir);
  return results;
}

interface ParsedTest {
  title: string;
  fullTitle: string;
  status: 'passed' | 'failed' | 'flaky' | 'pending' | 'skipped';
  durationMs: number;
  attempts: number;
  retries: number;
  errorMessage?: string;
  errorStack?: string;
}

function parseCypressJsonReport(reportPath: string): { tests: ParsedTest[]; durationMs: number } | null {
  if (!fs.existsSync(reportPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    const tests: ParsedTest[] = [];
    const results = raw.results ?? [];
    const visitSuite = (suite: any, prefix: string[]) => {
      const nextPrefix = suite.title ? [...prefix, suite.title] : prefix;
      for (const t of suite.tests ?? []) {
        const fullTitle = [...nextPrefix, t.title].join(' > ');
        const state = t.pass ? 'passed' : t.fail ? 'failed' : t.pending ? 'pending' : 'skipped';
        tests.push({
          title: t.title,
          fullTitle,
          status: state,
          durationMs: t.duration ?? 0,
          attempts: 1,
          retries: 0,
          errorMessage: t.err?.message || undefined,
          errorStack: t.err?.estack || undefined,
        });
      }
      for (const child of suite.suites ?? []) {
        visitSuite(child, nextPrefix);
      }
    };
    for (const r of results) {
      for (const s of r.suites ?? []) visitSuite(s, []);
    }
    return { tests, durationMs: raw.stats?.duration ?? 0 };
  } catch {
    return null;
  }
}

function runCypressSpec(args: CliArgs, specPath: string, reportPath: string): Promise<{ exitCode: number; durationMs: number }> {
  const start = Date.now();
  if (args.dryRun) {
    const simulatedMs = 150 + Math.floor(Math.random() * 250);
    return new Promise((resolve) =>
      setTimeout(() => resolve({ exitCode: 0, durationMs: simulatedMs }), simulatedMs),
    );
  }

  const cyArgs =
    args.cypressBin === 'npx'
      ? ['cypress', 'run', '--browser', args.browser, '--spec', specPath, '--reporter', 'json', '--reporter-options', `output=${reportPath}`]
      : ['run', '--browser', args.browser, '--spec', specPath, '--reporter', 'json', '--reporter-options', `output=${reportPath}`];

  if (args.configFile) {
    cyArgs.push('--config-file', args.configFile);
  }

  return new Promise((resolve) => {
    const child = spawn(args.cypressBin, cyArgs, { stdio: 'inherit', env: process.env });
    child.on('close', (code) => {
      resolve({ exitCode: code ?? 1, durationMs: Date.now() - start });
    });
    child.on('error', () => {
      resolve({ exitCode: 1, durationMs: Date.now() - start });
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const gl = detectGitLabEnv();
  const client = new CyDashClient({ baseUrl: args.api, recordKey: args.key });

  const specs = args.specs ?? discoverSpecFiles(path.resolve(process.cwd(), args.specDir));
  if (specs.length === 0) {
    console.error(`[cydash-runner] No Cypress spec files found under ${args.specDir}`);
    process.exit(1);
  }

  console.log(`[cydash-runner] Registering ${specs.length} specs as ${gl.workerName} (pipeline ${gl.ciBuildId})...`);
  const { run, worker } = await client.registerRun({
    projectSlug: args.project,
    ciBuildId: gl.ciBuildId,
    branch: gl.branch,
    commitSha: gl.commitSha,
    commitMessage: gl.commitMessage,
    commitAuthor: gl.commitAuthor,
    pipelineId: gl.pipelineId,
    pipelineUrl: gl.pipelineUrl,
    mergeRequestIid: gl.mergeRequestIid,
    mergeRequestUrl: gl.mergeRequestUrl,
    parallelTotal: gl.nodeTotal,
    groupName: args.group,
    browser: args.browser,
    specs,
    workerName: gl.workerName,
    nodeIndex: gl.nodeIndex,
    nodeTotal: gl.nodeTotal,
    gitlabJobId: gl.gitlabJobId,
    gitlabJobUrl: gl.gitlabJobUrl,
    runnerHost: gl.runnerHost,
  });

  console.log(`[cydash-runner] Joined run ${run.id} as worker ${worker.id}`);

  const hbTimer = setInterval(() => {
    client.heartbeat(run.id, worker.id, args.leaseSec).catch(() => {});
  }, args.heartbeatSec * 1000);
  hbTimer.unref();

  let hadFailure = false;
  let executedCount = 0;

  try {
    while (true) {
      const claim = await client.claimNextSpec(run.id, worker.id, args.leaseSec);
      if (claim.done || !claim.spec) {
        console.log(`[cydash-runner] Queue drained (executed ${executedCount} specs, run status: ${claim.runStatus}).`);
        break;
      }

      const spec = claim.spec;
      executedCount += 1;
      console.log(
        `[cydash-runner] Claimed ${spec.specPath} (est ${Math.round(spec.estimatedDurationMs / 1000)}s, attempt #${spec.claimAttempt}, ${claim.remainingPending} remaining)`,
      );

      const startedAt = Date.now();
      const tmpReport = path.join(os.tmpdir(), `cydash-report-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      const { exitCode, durationMs } = await runCypressSpec(args, spec.specPath, tmpReport);
      const parsed = args.dryRun ? null : parseCypressJsonReport(tmpReport);
      if (fs.existsSync(tmpReport)) fs.unlinkSync(tmpReport);

      const tests: ParsedTest[] = parsed?.tests ?? [
        {
          title: `spec execution (${spec.specPath})`,
          fullTitle: spec.specPath,
          status: exitCode === 0 ? 'passed' : 'failed',
          durationMs,
          attempts: 1,
          retries: 0,
          errorMessage: exitCode === 0 ? undefined : `Cypress exited with status code ${exitCode}`,
        },
      ];

      const failedTests = tests.filter((t) => t.status === 'failed').length;
      const flakyTests = tests.filter((t) => t.status === 'flaky').length;
      const passedTests = tests.filter((t) => t.status === 'passed').length;
      const skippedTests = tests.filter((t) => t.status === 'skipped' || t.status === 'pending').length;
      const status: 'passed' | 'failed' | 'flaky' =
        exitCode !== 0 || failedTests > 0 ? 'failed' : flakyTests > 0 ? 'flaky' : 'passed';

      if (status === 'failed') hadFailure = true;

      await client.reportSpec(run.id, {
        specExecutionId: spec.id,
        specPath: spec.specPath,
        workerId: worker.id,
        status,
        durationMs: parsed?.durationMs || durationMs,
        totalTests: tests.length,
        passedTests,
        failedTests,
        flakyTests,
        skippedTests,
        tests,
      });

      // Upload newly generated screenshots and videos from Cypress default folders
      if (!args.dryRun) {
        const screenshots = findNewFiles(path.resolve(process.cwd(), 'cypress/screenshots'), startedAt, ['.png', '.jpg', '.jpeg']);
        const videos = findNewFiles(path.resolve(process.cwd(), 'cypress/videos'), startedAt, ['.mp4', '.webm']);
        for (const file of screenshots) {
          await client
            .uploadArtifact(run.id, file, { specExecutionId: spec.id, specPath: spec.specPath, kind: 'screenshot' })
            .catch((err) => console.warn(`[cydash-runner] Screenshot upload skipped: ${err.message}`));
        }
        for (const file of videos) {
          await client
            .uploadArtifact(run.id, file, { specExecutionId: spec.id, specPath: spec.specPath, kind: 'video' })
            .catch((err) => console.warn(`[cydash-runner] Video upload skipped: ${err.message}`));
        }
      }
    }
  } finally {
    clearInterval(hbTimer);
  }

  console.log(`[cydash-runner] Dashboard: ${args.api.replace(/\/+$/, '')}/runs/${run.id}`);
  process.exit(hadFailure ? 1 : 0);
}

main().catch((err) => {
  console.error('[cydash-runner] Fatal error:', err);
  process.exit(1);
});
