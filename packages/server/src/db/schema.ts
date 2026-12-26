export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  record_key TEXT NOT NULL UNIQUE,
  default_branch TEXT NOT NULL DEFAULT 'main',
  gitlab_url TEXT,
  gitlab_project_id TEXT,
  gitlab_project_path TEXT,
  gitlab_token TEXT,
  gitlab_webhook_secret TEXT,
  post_commit_status INTEGER NOT NULL DEFAULT 1,
  post_mr_comment INTEGER NOT NULL DEFAULT 1,
  max_retries INTEGER NOT NULL DEFAULT 2,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ci_build_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running', 'passed', 'failed', 'cancelled', 'timed_out')),
  branch TEXT NOT NULL DEFAULT 'main',
  commit_sha TEXT NOT NULL DEFAULT '',
  commit_message TEXT DEFAULT '',
  commit_author TEXT DEFAULT '',
  pipeline_id TEXT,
  pipeline_url TEXT,
  merge_request_iid TEXT,
  merge_request_url TEXT,
  parallel_total INTEGER NOT NULL DEFAULT 1,
  group_name TEXT NOT NULL DEFAULT 'e2e',
  browser TEXT NOT NULL DEFAULT 'chrome',
  cypress_version TEXT DEFAULT '',
  total_specs INTEGER NOT NULL DEFAULT 0,
  completed_specs INTEGER NOT NULL DEFAULT 0,
  passed_specs INTEGER NOT NULL DEFAULT 0,
  failed_specs INTEGER NOT NULL DEFAULT 0,
  flaky_specs INTEGER NOT NULL DEFAULT 0,
  skipped_specs INTEGER NOT NULL DEFAULT 0,
  total_tests INTEGER NOT NULL DEFAULT 0,
  passed_tests INTEGER NOT NULL DEFAULT 0,
  failed_tests INTEGER NOT NULL DEFAULT 0,
  flaky_tests INTEGER NOT NULL DEFAULT 0,
  skipped_tests INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  cumulative_spec_ms INTEGER NOT NULL DEFAULT 0,
  mr_note_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(project_id, ci_build_id, group_name)
);

CREATE TABLE IF NOT EXISTS workers (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  worker_name TEXT NOT NULL,
  node_index INTEGER NOT NULL DEFAULT 1,
  node_total INTEGER NOT NULL DEFAULT 1,
  gitlab_job_id TEXT,
  gitlab_job_url TEXT,
  runner_host TEXT,
  status TEXT NOT NULL CHECK(status IN ('active', 'idle', 'finished', 'stale', 'cancelled')),
  last_heartbeat_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  specs_completed INTEGER NOT NULL DEFAULT 0,
  UNIQUE(run_id, worker_name)
);

CREATE TABLE IF NOT EXISTS spec_executions (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  spec_path TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'claimed', 'passed', 'failed', 'flaky', 'skipped')),
  estimated_duration_ms INTEGER NOT NULL DEFAULT 30000,
  actual_duration_ms INTEGER,
  worker_id TEXT REFERENCES workers(id) ON DELETE SET NULL,
  claim_attempt INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 2,
  lease_expires_at TEXT,
  total_tests INTEGER NOT NULL DEFAULT 0,
  passed_tests INTEGER NOT NULL DEFAULT 0,
  failed_tests INTEGER NOT NULL DEFAULT 0,
  flaky_tests INTEGER NOT NULL DEFAULT 0,
  skipped_tests INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  claimed_at TEXT,
  started_at TEXT,
  finished_at TEXT,
  UNIQUE(run_id, spec_path)
);

CREATE TABLE IF NOT EXISTS test_results (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  spec_execution_id TEXT NOT NULL REFERENCES spec_executions(id) ON DELETE CASCADE,
  spec_path TEXT NOT NULL,
  title TEXT NOT NULL,
  full_title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('passed', 'failed', 'flaky', 'pending', 'skipped')),
  duration_ms INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 1,
  retries INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  error_stack TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  spec_execution_id TEXT REFERENCES spec_executions(id) ON DELETE CASCADE,
  spec_path TEXT,
  test_title TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('screenshot', 'video', 'log', 'other')),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  storage_driver TEXT NOT NULL DEFAULT 'local',
  storage_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'gitlab',
  event_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('processed', 'ignored', 'failed')),
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_runs_project_created ON runs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_pipeline ON runs(pipeline_id);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);
CREATE INDEX IF NOT EXISTS idx_spec_exec_run_status ON spec_executions(run_id, status);
CREATE INDEX IF NOT EXISTS idx_spec_exec_project_spec ON spec_executions(project_id, spec_path, finished_at DESC);
CREATE INDEX IF NOT EXISTS idx_test_results_project_title ON test_results(project_id, full_title, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_test_results_run ON test_results(run_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(run_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_spec ON artifacts(spec_execution_id);
CREATE INDEX IF NOT EXISTS idx_workers_run ON workers(run_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_created ON webhook_events(created_at DESC);
`;
