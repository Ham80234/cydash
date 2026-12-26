import type { FastifyInstance } from 'fastify';
import type { DB } from '../db/index.js';
import { getFlakyTests, getOverviewAnalytics, getSpecAnalytics } from '../services/analytics.js';
import type { AppConfig } from '../config.js';

export async function registerAnalyticsRoutes(app: FastifyInstance, db: DB, config: AppConfig) {
  app.get<{ Querystring: { projectId?: string; days?: string } }>('/api/analytics/overview', async (req) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days ?? 14)));
    let projectId = req.query.projectId;
    if (projectId) {
      const p = db.prepare('SELECT id FROM projects WHERE id = ? OR slug = ?').get(projectId, projectId) as
        | { id: string }
        | undefined;
      projectId = p?.id ?? projectId;
    }
    return getOverviewAnalytics(db, projectId, days);
  });

  app.get<{ Querystring: { projectId?: string; days?: string; limit?: string } }>(
    '/api/analytics/flaky',
    async (req) => {
      const days = Math.min(90, Math.max(1, Number(req.query.days ?? 30)));
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
      let projectId = req.query.projectId;
      if (projectId) {
        const p = db.prepare('SELECT id FROM projects WHERE id = ? OR slug = ?').get(projectId, projectId) as
          | { id: string }
          | undefined;
        projectId = p?.id ?? projectId;
      }
      return { flakyTests: getFlakyTests(db, projectId, days, limit), days };
    },
  );

  app.get<{ Querystring: { projectId?: string; days?: string } }>('/api/analytics/specs', async (req) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days ?? 30)));
    let projectId = req.query.projectId;
    if (projectId) {
      const p = db.prepare('SELECT id FROM projects WHERE id = ? OR slug = ?').get(projectId, projectId) as
        | { id: string }
        | undefined;
      projectId = p?.id ?? projectId;
    }
    return { specs: getSpecAnalytics(db, projectId, days), days };
  });

  app.get('/api/system/info', async () => {
    return {
      version: '1.0.0',
      storageDriver: config.storageDriver,
      s3Bucket: config.storageDriver === 's3' ? config.s3.bucket : null,
      workerLeaseTimeoutSec: config.workerLeaseTimeoutSec,
      maxSpecRetries: config.maxSpecRetries,
      gitlabConfigured: Boolean(config.gitlab.token),
      gitlabUrl: config.gitlab.url,
      baseUrl: config.baseUrl,
    };
  });
}
