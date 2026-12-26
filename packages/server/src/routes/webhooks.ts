import type { FastifyInstance } from 'fastify';
import type { DB } from '../db/index.js';
import type { AppConfig } from '../config.js';
import { handleGitLabWebhook, verifyGitLabWebhookToken } from '../services/gitlab.js';

export async function registerWebhookRoutes(app: FastifyInstance, db: DB, config: AppConfig) {
  app.post<{ Params: { projectSlug?: string } }>('/api/webhooks/gitlab', async (req, reply) => {
    const token = typeof req.headers['x-gitlab-token'] === 'string' ? req.headers['x-gitlab-token'] : undefined;
    const event = typeof req.headers['x-gitlab-event'] === 'string' ? req.headers['x-gitlab-event'] : undefined;

    if (!verifyGitLabWebhookToken(config.gitlab.webhookSecret, token)) {
      return reply.code(401).send({ error: 'Invalid X-Gitlab-Token signature' });
    }

    const result = handleGitLabWebhook(db, event, req.body);
    return { ok: true, ...result };
  });

  app.post<{ Params: { projectSlug: string } }>('/api/webhooks/gitlab/:projectSlug', async (req, reply) => {
    const project = db.prepare('SELECT * FROM projects WHERE id = ? OR slug = ?').get(
      req.params.projectSlug,
      req.params.projectSlug,
    ) as any;

    const token = typeof req.headers['x-gitlab-token'] === 'string' ? req.headers['x-gitlab-token'] : undefined;
    const event = typeof req.headers['x-gitlab-event'] === 'string' ? req.headers['x-gitlab-event'] : undefined;
    const expectedSecret = project?.gitlab_webhook_secret || config.gitlab.webhookSecret;

    if (!verifyGitLabWebhookToken(expectedSecret, token)) {
      return reply.code(401).send({ error: 'Invalid X-Gitlab-Token signature' });
    }

    const result = handleGitLabWebhook(db, event, req.body, project?.id);
    return { ok: true, ...result };
  });

  app.get<{ Querystring: { projectId?: string; limit?: string } }>('/api/webhooks/events', async (req) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
    const events = req.query.projectId
      ? db.prepare(`
          SELECT id, project_id, source, event_type, status, summary, created_at
          FROM webhook_events
          WHERE project_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `).all(req.query.projectId, limit)
      : db.prepare(`
          SELECT id, project_id, source, event_type, status, summary, created_at
          FROM webhook_events
          ORDER BY created_at DESC
          LIMIT ?
        `).all(limit);

    return { events };
  });
}
