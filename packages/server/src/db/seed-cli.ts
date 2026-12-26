import { loadConfig } from '../config.js';
import { createDatabase } from './index.js';
import { createArtifactStorage } from '../services/storage.js';
import { seedDemoData } from './seed.js';

async function run() {
  const config = loadConfig();
  const db = createDatabase(config.dbPath);
  const storage = createArtifactStorage(config);

  const count = (db.prepare('SELECT COUNT(*) AS count FROM projects').get() as { count: number }).count;
  if (count > 0 && !process.argv.includes('--force')) {
    console.log('Database already contains data. Pass --force to wipe and reseed.');
    db.close();
    return;
  }

  if (process.argv.includes('--force')) {
    db.exec('DELETE FROM webhook_events; DELETE FROM artifacts; DELETE FROM test_results; DELETE FROM spec_executions; DELETE FROM workers; DELETE FROM runs; DELETE FROM projects;');
  }

  await seedDemoData(db, storage);
  console.log(`Seeded CyDash database at ${config.dbPath}`);
  db.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
