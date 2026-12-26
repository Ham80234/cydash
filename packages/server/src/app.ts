import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { AppConfig } from './config.js';
import { createDatabase, type DB } from './db/index.js';
import { createArtifactStorage, type ArtifactStorage } from './services/storage.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerRunRoutes } from './routes/runs.js';
import { registerArtifactRoutes } from './routes/artifacts.js';
import { registerAnalyticsRoutes } from './routes/analytics.js';
import { registerWebhookRoutes } from './routes/webhooks.js';

export interface BuildAppOptions {
  config: AppConfig;
  db?: DB;
  storage?: ArtifactStorage;
}

export async function buildApp({ config, db: providedDb, storage: providedStorage }: BuildAppOptions) {
  const db = providedDb ?? createDatabase(config.dbPath);
  const storage = providedStorage ?? createArtifactStorage(config);

  const app = Fastify({
    logger: config.nodeEnv === 'test' ? false : { level: 'info' },
    bodyLimit: 10 * 1024 * 1024,
  });

  await app.register(cors, { origin: true });
  await app.register(multipart, {
    limits: {
      fileSize: 200 * 1024 * 1024, // 200MB for Cypress videos
      files: 1,
    },
  });

  app.get('/api/health', async () => ({
    status: 'ok',
    driver: storage.driver,
    timestamp: new Date().toISOString(),
  }));

  await registerProjectRoutes(app, db);
  await registerRunRoutes(app, db, config);
  await registerArtifactRoutes(app, db, storage);
  await registerAnalyticsRoutes(app, db, config);
  await registerWebhookRoutes(app, db, config);

  // Serve built Vue SPA if present
  if (fs.existsSync(config.webDistDir)) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: `API route not found: ${req.method} ${req.url}` });
      }
      return reply.sendFile('index.html', path.join(config.webDistDir));
    });
  } else {
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: `API route not found: ${req.method} ${req.url}` });
      }
      return reply.code(200).type('text/html').send(`
        <!doctype html>
        <html lang="en">
          <head><meta charset="utf-8"><title>CyDash API</title></head>
          <body style="font-family:system-ui;padding:48px;color:#111827">
            <h1>CyDash API is running</h1>
            <p>Frontend bundle not found at <code>${config.webDistDir}</code>. Run <code>npm run build:web</code> or start Vite dev server.</p>
          </body>
        </html>
      `);
    });
  }

  return { app, db, storage };
}
