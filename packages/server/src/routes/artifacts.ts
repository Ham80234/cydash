import crypto from 'node:crypto';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { DB } from '../db/index.js';
import type { ArtifactStorage } from '../services/storage.js';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.log': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
};

function inferKind(mime: string, fileName: string): 'screenshot' | 'video' | 'log' | 'other' {
  if (mime.startsWith('image/')) return 'screenshot';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('text/') || fileName.endsWith('.log')) return 'log';
  return 'other';
}

export async function registerArtifactRoutes(app: FastifyInstance, db: DB, storage: ArtifactStorage) {
  app.post<{ Params: { runId: string } }>('/api/runs/:runId/artifacts', async (req, reply) => {
    const run = db.prepare('SELECT id, project_id FROM runs WHERE id = ?').get(req.params.runId) as
      | { id: string; project_id: string }
      | undefined;
    if (!run) return reply.code(404).send({ error: 'Run not found' });

    const data = await req.file();
    if (!data) return reply.code(400).send({ error: 'Missing file upload' });

    const buffer = await data.toBuffer();
    const fields = data.fields as Record<string, { value?: string } | undefined>;
    const specExecutionId = fields.specExecutionId?.value || null;
    const specPath = fields.specPath?.value || null;
    const testTitle = fields.testTitle?.value || null;
    const declaredKind = fields.kind?.value;

    const ext = path.extname(data.filename).toLowerCase();
    const mimeType = data.mimetype && data.mimetype !== 'application/octet-stream'
      ? data.mimetype
      : MIME_BY_EXT[ext] ?? 'application/octet-stream';
    const kind =
      declaredKind === 'screenshot' || declaredKind === 'video' || declaredKind === 'log' || declaredKind === 'other'
        ? declaredKind
        : inferKind(mimeType, data.filename);

    const artifactId = crypto.randomUUID();
    const safeFileName = path.basename(data.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `${run.project_id}/${run.id}/${artifactId}-${safeFileName}`;

    const stored = await storage.put(storageKey, buffer, mimeType);

    db.prepare(`
      INSERT INTO artifacts (
        id, run_id, project_id, spec_execution_id, spec_path, test_title,
        kind, file_name, mime_type, size_bytes, storage_driver, storage_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      artifactId,
      run.id,
      run.project_id,
      specExecutionId,
      specPath,
      testTitle,
      kind,
      safeFileName,
      mimeType,
      stored.sizeBytes,
      stored.driver,
      stored.key,
    );

    const row = db.prepare('SELECT * FROM artifacts WHERE id = ?').get(artifactId);
    return reply.code(201).send({ artifact: row });
  });

  app.get<{ Params: { runId: string } }>('/api/runs/:runId/artifacts', async (req) => {
    const artifacts = db.prepare('SELECT * FROM artifacts WHERE run_id = ? ORDER BY created_at ASC').all(
      req.params.runId,
    );
    return { artifacts };
  });

  app.get<{ Params: { id: string } }>('/api/artifacts/:id/raw', async (req, reply) => {
    const artifact = db.prepare('SELECT * FROM artifacts WHERE id = ?').get(req.params.id) as any;
    if (!artifact) return reply.code(404).send({ error: 'Artifact not found' });

    const rangeHeader = req.headers.range;
    const totalSize = Number(artifact.size_bytes ?? 0);

    if (rangeHeader && totalSize > 0) {
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
        if (start <= end && start < totalSize) {
          const result = await storage.getStream(artifact.storage_key, { start, end });
          if (!result) return reply.code(404).send({ error: 'Artifact file missing from storage' });
          reply
            .code(206)
            .header('Content-Range', `bytes ${start}-${end}/${totalSize}`)
            .header('Accept-Ranges', 'bytes')
            .header('Content-Length', String(end - start + 1))
            .type(artifact.mime_type);
          return reply.send(result.stream);
        }
      }
    }

    const result = await storage.getStream(artifact.storage_key);
    if (!result) return reply.code(404).send({ error: 'Artifact file missing from storage' });

    reply
      .header('Accept-Ranges', 'bytes')
      .header('Cache-Control', 'public, max-age=3600')
      .type(artifact.mime_type);
    if (result.sizeBytes > 0) {
      reply.header('Content-Length', String(result.sizeBytes));
    }
    return reply.send(result.stream);
  });
}
