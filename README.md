# CyDash

Self-hosted Cypress parallel test orchestrator and dashboard tailored for **GitLab CI/CD**.

## Features

- **Dynamic LPT Spec Orchestration**: Parallel GitLab CI jobs (`parallel: N`) join the same `CI_PIPELINE_ID` run and dynamically pull the longest remaining spec first using recency-weighted duration history (Longest Processing Time scheduling).
- **Worker Leases & Crash Recovery**: Active jobs send heartbeats; if a GitLab runner is preempted or fails, expired spec leases are automatically reclaimed so healthy sibling jobs finish the suite.
- **Artifact Uploads (Local or S3)**: Upload Cypress failure screenshots and videos directly to local disk or any S3-compatible bucket (MinIO, R2, AWS S3). Video streaming supports HTTP byte-range requests.
- **Flaky Test & Retry Analytics**: Tracks retries and pass/fail toggles over time, computes flakiness scores, and displays 12-run status timelines with expandable error traces.
- **GitLab Integration**:
  - Posts commit statuses (`cydash/<group>`) back to GitLab commits.
  - Creates and updates Merge Request summary comments with failed/flaky spec breakdowns.
  - Receives GitLab Pipeline & Job webhooks (`POST /api/webhooks/gitlab/:projectSlug`) with timing-safe `X-Gitlab-Token` verification to cancel aborted runs and immediately release specs from crashed jobs.
- **Vue 3 + Vite Dashboard**: Light and dark theme observability console with parallel worker Gantt timelines, trend charts, spec timing sparklines, artifact lightbox, and live `.gitlab-ci.yml` snippet generator.

## Architecture

- `packages/server` — Fastify + TypeScript + SQLite (`better-sqlite3`, WAL mode) API & static SPA host
- `packages/runner` — Zero-dependency Node CLI (`cydash-runner`) that auto-detects GitLab CI env vars
- `packages/web` — Vue 3 + Vite + Vanilla CSS dashboard

## Quick Start

```bash
npm install
npm run build
npm start
```

Open `http://localhost:4000`. On first start (with `SEED_DEMO_DATA=true`), CyDash seeds realistic parallel GitLab CI runs, flaky test histories, webhook logs, and sample SVG failure screenshots.

To run tests:

```bash
npm test
```

To run with Docker Compose:

```bash
docker compose up --build
```

## Using in GitLab CI

See [`.gitlab-ci.example.yml`](./.gitlab-ci.example.yml) or copy the pre-filled snippet from **GitLab & Setup** inside the dashboard.

1. Set `CYDASH_API_URL` and `CYDASH_RECORD_KEY` as CI/CD variables in GitLab.
2. Run `cydash-runner` inside a `parallel: 4` job:
   ```yaml
   cypress:e2e:
     stage: test
     parallel: 4
     script:
       - npx cydash-runner --api "$CYDASH_API_URL" --key "$CYDASH_RECORD_KEY" --spec-dir cypress/e2e
   ```
3. (Optional) Simulate 2 parallel GitLab workers locally against a running CyDash server:
   ```bash
   CI_PIPELINE_ID=local-99 CI_NODE_INDEX=1 CI_NODE_TOTAL=2 node packages/runner/dist/cli.js --api http://localhost:4000 --key <RECORD_KEY> --specs cypress/e2e/a.cy.ts,cypress/e2e/b.cy.ts,cypress/e2e/c.cy.ts --dry-run &
   CI_PIPELINE_ID=local-99 CI_NODE_INDEX=2 CI_NODE_TOTAL=2 node packages/runner/dist/cli.js --api http://localhost:4000 --key <RECORD_KEY> --specs cypress/e2e/a.cy.ts,cypress/e2e/b.cy.ts,cypress/e2e/c.cy.ts --dry-run &
   wait
   ```

## Environment Variables

See [`.env.example`](./.env.example) for SQLite path, S3-compatible artifact storage, worker lease timeout, and GitLab token configuration.
