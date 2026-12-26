import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

export interface AppConfig {
  port: number;
  host: string;
  baseUrl: string;
  nodeEnv: string;
  dbPath: string;
  seedDemoData: boolean;
  workerLeaseTimeoutSec: number;
  maxSpecRetries: number;
  storageDriver: 'local' | 's3';
  artifactsDir: string;
  s3: {
    bucket: string;
    region: string;
    endpoint?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    forcePathStyle: boolean;
  };
  gitlab: {
    url: string;
    token?: string;
    webhookSecret?: string;
  };
  webDistDir: string;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const port = Number(process.env.PORT ?? 4000);
  const storageDriver = process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local';

  return {
    port,
    host: process.env.HOST ?? '0.0.0.0',
    baseUrl: process.env.BASE_URL ?? `http://localhost:${port}`,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    dbPath: path.resolve(process.env.DB_PATH ?? path.join(repoRoot, 'data', 'cydash.sqlite')),
    seedDemoData: process.env.SEED_DEMO_DATA !== 'false',
    workerLeaseTimeoutSec: Number(process.env.WORKER_LEASE_TIMEOUT_SEC ?? 180),
    maxSpecRetries: Number(process.env.MAX_SPEC_RETRIES ?? 2),
    storageDriver,
    artifactsDir: path.resolve(process.env.ARTIFACTS_DIR ?? path.join(repoRoot, 'data', 'artifacts')),
    s3: {
      bucket: process.env.S3_BUCKET ?? '',
      region: process.env.S3_REGION ?? 'us-east-1',
      endpoint: process.env.S3_ENDPOINT || undefined,
      accessKeyId: process.env.S3_ACCESS_KEY_ID || undefined,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || undefined,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    },
    gitlab: {
      url: (process.env.GITLAB_URL ?? 'https://gitlab.com').replace(/\/+$/, ''),
      token: process.env.GITLAB_TOKEN || undefined,
      webhookSecret: process.env.GITLAB_WEBHOOK_SECRET || undefined,
    },
    webDistDir: path.resolve(process.env.WEB_DIST_DIR ?? path.join(repoRoot, 'packages', 'web', 'dist')),
    ...overrides,
  };
}
