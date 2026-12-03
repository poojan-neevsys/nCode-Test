import { createApp } from './app';
import { loadConfig } from './config';
import { applyMigrations, openDatabase } from './db';

function main(): void {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);

  const applied = applyMigrations(db);
  if (applied.length > 0) {
    console.log(`Applied migrations: ${applied.join(', ')}`);
  }

  const app = createApp({ db, compensationKey: config.compensationKey });
  app.listen(config.port, () => {
    console.log(`HR Onboarding Portal listening on port ${config.port}`);
  });
}

main();
