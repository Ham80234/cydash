import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { seedDemoData } from './db/seed.js';

async function main() {
  const config = loadConfig();
  const { app, db, storage } = await buildApp({ config });

  if (config.seedDemoData) {
    const projectCount = (db.prepare('SELECT COUNT(*) AS count FROM projects').get() as { count: number }).count;
    if (projectCount === 0) {
      app.log.info('Seeding realistic GitLab CI demo data...');
      await seedDemoData(db, storage);
      app.log.info('Demo data seeded.');
    }
  }

  await app.listen({ port: config.port, host: config.host });
  app.log.info(`CyDash server listening at http://${config.host}:${config.port}`);

  const shutdown = async () => {
    app.log.info('Shutting down CyDash server...');
    await app.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
