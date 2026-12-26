export interface Project {
  id: string;
  slug: string;
  name: string;
  description: string;
  recordKey: string;
  defaultBranch: string;
  gitlabUrl: string;
  gitlabProjectId: string;
  gitlabProjectPath: string;
  hasGitlabToken: boolean;
  hasWebhookSecret: boolean;
  postCommitStatus: boolean;
  postMrComment: boolean;
  maxRetries: number;
  createdAt: string;
  updatedAt: string;
  runCount: number;
  lastRunStatus: string | null;
  lastRunAt: string | null;
}

export interface RunSummary {
  id: string;
  project_id: string;
  project_name?: string;
  project_slug?: string;
  ci_build_id: string;
  status: 'running' | 'passed' | 'failed' | 'cancelled' | 'timed_out';
  branch: string;
  commit_sha: string;
  commit_message: string;
  commit_author: string;
  pipeline_id: string | null;
  pipeline_url: string | null;
  merge_request_iid: string | null;
  merge_request_url: string | null;
  parallel_total: number;
  group_name: string;
  browser: string;
  cypress_version: string;
  total_specs: number;
  completed_specs: number;
  passed_specs: number;
  failed_specs: number;
  flaky_specs: number;
  skipped_specs: number;
  total_tests: number;
  passed_tests: number;
  failed_tests: number;
  flaky_tests: number;
  skipped_tests: number;
  duration_ms: number;
  cumulative_spec_ms: number;
  active_workers?: number;
  worker_count?: number;
  artifact_count?: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  gitlab_url?: string;
  gitlab_project_path?: string;
}

export interface Worker {
  id: string;
  run_id: string;
  worker_name: string;
  node_index: number;
  node_total: number;
  gitlab_job_id: string | null;
  gitlab_job_url: string | null;
  runner_host: string | null;
  status: 'active' | 'idle' | 'finished' | 'stale' | 'cancelled';
  last_heartbeat_at: string;
  started_at: string;
  finished_at: string | null;
  specs_completed: number;
}

export interface SpecExecution {
  id: string;
  run_id: string;
  project_id: string;
  spec_path: string;
  status: 'pending' | 'claimed' | 'passed' | 'failed' | 'flaky' | 'skipped';
  estimated_duration_ms: number;
  actual_duration_ms: number | null;
  worker_id: string | null;
  worker_name: string | null;
  node_index: number | null;
  claim_attempt: number;
  max_retries: number;
  total_tests: number;
  passed_tests: number;
  failed_tests: number;
  flaky_tests: number;
  skipped_tests: number;
  error_summary: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface TestResult {
  id: string;
  run_id: string;
  spec_execution_id: string;
  spec_path: string;
  title: string;
  full_title: string;
  status: 'passed' | 'failed' | 'flaky' | 'pending' | 'skipped';
  duration_ms: number;
  attempts: number;
  retries: number;
  error_message: string | null;
  error_stack: string | null;
}

export interface Artifact {
  id: string;
  run_id: string;
  spec_execution_id: string | null;
  spec_path: string | null;
  test_title: string | null;
  kind: 'screenshot' | 'video' | 'log' | 'other';
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_driver: string;
  created_at: string;
}

export interface FlakyTestItem {
  projectId: string;
  projectName: string;
  specPath: string;
  title: string;
  fullTitle: string;
  totalExecutions: number;
  flakyCount: number;
  failCount: number;
  passCount: number;
  totalRetries: number;
  flakyScore: number;
  avgDurationMs: number;
  lastSeenAt: string;
  latestError: string | null;
  recentHistory: Array<{
    status: string;
    retries: number;
    durationMs: number;
    runId: string;
    createdAt: string;
  }>;
}

export interface SpecAnalyticsItem {
  projectId: string;
  projectName: string;
  specPath: string;
  runCount: number;
  passCount: number;
  failCount: number;
  flakyCount: number;
  passRate: number;
  flakyRate: number;
  avgDurationMs: number;
  minDurationMs: number;
  maxDurationMs: number;
  estimatedDurationMs: number;
  lastFinishedAt: string;
  history: Array<{
    durationMs: number;
    status: string;
    finishedAt: string;
    runId: string;
  }>;
}

export interface OverviewData {
  days: number;
  kpis: {
    totalRuns: number;
    passedRuns: number;
    failedRuns: number;
    runningRuns: number;
    passRate: number;
    flakyRate: number;
    flakyTestsCount: number;
    totalTests: number;
    avgDurationMs: number;
    avgParallelSpeedup: number;
    timeSavedMs: number;
  };
  trends: Array<{
    day: string;
    totalRuns: number;
    passedRuns: number;
    failedRuns: number;
    passRate: number;
    avgDurationMs: number;
    flakyTests: number;
    totalTests: number;
  }>;
  activeRuns: RunSummary[];
  recentRuns: RunSummary[];
  topFlakyTests: FlakyTestItem[];
}
