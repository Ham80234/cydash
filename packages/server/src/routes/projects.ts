import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DB } from '../db/index.js';

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || `project-${Date.now()}`
  );
}

function generateRecordKey(): string {
  return `cy_${crypto.randomBytes(18).toString('hex')}`;
}

function sanitizeProject(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description ?? '',
    recordKey: row.record_key,
    defaultBranch: row.default_branch,
    gitlabUrl: row.gitlab_url ?? '',
    gitlabProjectId: row.gitlab_project_id ?? '',
    gitlabProjectPath: row.gitlab_project_path ?? '',
    hasGitlabToken: Boolean(row.gitlab_token),
    hasWebhookSecret: Boolean(row.gitlab_webhook_secret),
    postCommitStatus: Boolean(row.post_commit_status),
    postMrComment: Boolean(row.post_mr_comment),
    maxRetries: row.max_retries ?? 2,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    runCount: row.run_count ?? 0,
    lastRunStatus: row.last_run_status ?? null,
    lastRunAt: row.last_run_at ?? null,
  };
}

const createProjectSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z.string().min(1).max(60).optional(),
  description: z.string().max(400).optional(),
  defaultBranch: z.string().min(1).max(100).optional(),
  gitlabUrl: z.string().max(300).optional(),
  gitlabProjectId: z.string().max(100).optional(),
  gitlabProjectPath: z.string().max(200).optional(),
  gitlabToken: z.string().max(300).optional(),
  gitlabWebhookSecret: z.string().max(200).optional(),
  postCommitStatus: z.boolean().optional(),
  postMrComment: z.boolean().optional(),
  maxRetries: z.number().int().min(0).max(5).optional(),
});

const updateProjectSchema = createProjectSchema.partial();

export async function registerProjectRoutes(app: FastifyInstance, db: DB) {
  app.get('/api/projects', async () => {
    const rows = db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM runs r WHERE r.project_id = p.id) AS run_count,
        (SELECT status FROM runs r WHERE r.project_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS last_run_status,
        (SELECT created_at FROM runs r WHERE r.project_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS last_run_at
      FROM projects p
      ORDER BY p.created_at ASC
    `).all();
    return { projects: rows.map(sanitizeProject) };
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id', async (req, reply) => {
    const row = db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM runs r WHERE r.project_id = p.id) AS run_count,
        (SELECT status FROM runs r WHERE r.project_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS last_run_status,
        (SELECT created_at FROM runs r WHERE r.project_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS last_run_at
      FROM projects p
      WHERE p.id = ? OR p.slug = ?
    `).get(req.params.id, req.params.id);
    if (!row) return reply.code(404).send({ error: 'Project not found' });
    return { project: sanitizeProject(row) };
  });

  app.post('/api/projects', async (req, reply) => {
    const parsed = createProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid project payload', details: parsed.error.flatten() });
    }
    const data = parsed.data;
    const id = crypto.randomUUID();
    let slug = slugify(data.slug ?? data.name);
    const existingSlug = db.prepare('SELECT id FROM projects WHERE slug = ?').get(slug);
    if (existingSlug) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const recordKey = generateRecordKey();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO projects (
        id, slug, name, description, record_key, default_branch,
        gitlab_url, gitlab_project_id, gitlab_project_path, gitlab_token, gitlab_webhook_secret,
        post_commit_status, post_mr_comment, max_retries, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      slug,
      data.name,
      data.description ?? '',
      recordKey,
      data.defaultBranch ?? 'main',
      data.gitlabUrl || null,
      data.gitlabProjectId || null,
      data.gitlabProjectPath || null,
      data.gitlabToken || null,
      data.gitlabWebhookSecret || null,
      data.postCommitStatus === false ? 0 : 1,
      data.postMrComment === false ? 0 : 1,
      data.maxRetries ?? 2,
      now,
      now,
    );

    const created = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    return reply.code(201).send({ project: sanitizeProject(created) });
  });

  app.patch<{ Params: { id: string } }>('/api/projects/:id', async (req, reply) => {
    const existing = db.prepare('SELECT * FROM projects WHERE id = ? OR slug = ?').get(
      req.params.id,
      req.params.id,
    ) as any;
    if (!existing) return reply.code(404).send({ error: 'Project not found' });

    const parsed = updateProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid update payload', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE projects SET
        name = COALESCE(?, name),
        description = COALESCE(?, description),
        default_branch = COALESCE(?, default_branch),
        gitlab_url = COALESCE(?, gitlab_url),
        gitlab_project_id = COALESCE(?, gitlab_project_id),
        gitlab_project_path = COALESCE(?, gitlab_project_path),
        gitlab_token = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE gitlab_token END,
        gitlab_webhook_secret = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE gitlab_webhook_secret END,
        post_commit_status = COALESCE(?, post_commit_status),
        post_mr_comment = COALESCE(?, post_mr_comment),
        max_retries = COALESCE(?, max_retries),
        updated_at = ?
      WHERE id = ?
    `).run(
      d.name ?? null,
      d.description ?? null,
      d.defaultBranch ?? null,
      d.gitlabUrl ?? null,
      d.gitlabProjectId ?? null,
      d.gitlabProjectPath ?? null,
      d.gitlabToken ?? null,
      d.gitlabToken ?? null,
      d.gitlabToken ?? null,
      d.gitlabWebhookSecret ?? null,
      d.gitlabWebhookSecret ?? null,
      d.gitlabWebhookSecret ?? null,
      d.postCommitStatus === undefined ? null : d.postCommitStatus ? 1 : 0,
      d.postMrComment === undefined ? null : d.postMrComment ? 1 : 0,
      d.maxRetries ?? null,
      now,
      existing.id,
    );

    const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(existing.id);
    return { project: sanitizeProject(updated) };
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/rotate-key', async (req, reply) => {
    const existing = db.prepare('SELECT * FROM projects WHERE id = ? OR slug = ?').get(
      req.params.id,
      req.params.id,
    ) as any;
    if (!existing) return reply.code(404).send({ error: 'Project not found' });

    const recordKey = generateRecordKey();
    db.prepare('UPDATE projects SET record_key = ?, updated_at = ? WHERE id = ?').run(
      recordKey,
      new Date().toISOString(),
      existing.id,
    );
    const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(existing.id);
    return { project: sanitizeProject(updated) };
  });

  app.delete<{ Params: { id: string } }>('/api/projects/:id', async (req, reply) => {
    const existing = db.prepare('SELECT id FROM projects WHERE id = ? OR slug = ?').get(
      req.params.id,
      req.params.id,
    ) as { id: string } | undefined;
    if (!existing) return reply.code(404).send({ error: 'Project not found' });
    db.prepare('DELETE FROM projects WHERE id = ?').run(existing.id);
    return { deleted: true };
  });
}
