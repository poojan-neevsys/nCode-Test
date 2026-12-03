import { createApp } from './app';
import { loadConfig } from './config';
import { applyMigrations, openDatabase } from './db';
import { createTransport, startDeliveryWorker } from './notifications';

function main(): void {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);

  const applied = applyMigrations(db);
  if (applied.length > 0) {
    console.log(`Applied migrations: ${applied.join(', ')}`);
  }

  // Notifications story, criterion 3: the delivery worker runs every 5 seconds while the server runs.
  startDeliveryWorker(db, createTransport(config.notifyTransport, db));

  const app = createApp({
    db,
    compensationKey: config.compensationKey,
    publicBaseUrl: config.publicBaseUrl,
    invitationTtlHours: config.invitationTtlHours,
    candidateSessionHours: config.candidateSessionHours,
  });
  app.listen(config.port, () => {
    console.log(`HR Onboarding Portal listening on port ${config.port}`);
  });
}

main();
