import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations } from './db';

test('applyMigrations applies files in name order and skips them on a subsequent run', (t) => {
  const migrationsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-migrations-'));
  const db = new DatabaseSync(':memory:');
  t.after(() => {
    db.close();
    fs.rmSync(migrationsDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(migrationsDir, '002_second.sql'), "INSERT INTO migration_order (name) VALUES ('second');");
  fs.writeFileSync(
    path.join(migrationsDir, '001_first.sql'),
    "CREATE TABLE migration_order (name TEXT NOT NULL); INSERT INTO migration_order (name) VALUES ('first');",
  );

  assert.deepEqual(applyMigrations(db, migrationsDir), ['001_first.sql', '002_second.sql']);
  const rows = db.prepare('SELECT name FROM migration_order ORDER BY rowid').all() as { name: string }[];
  assert.deepEqual(rows.map((row) => row.name), ['first', 'second']);
  assert.deepEqual(applyMigrations(db, migrationsDir), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()?.count, 2);
});

test('applyMigrations rolls back a failed migration and does not record it', (t) => {
  const migrationsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-migrations-'));
  const db = new DatabaseSync(':memory:');
  t.after(() => {
    db.close();
    fs.rmSync(migrationsDir, { recursive: true, force: true });
  });

  fs.writeFileSync(
    path.join(migrationsDir, '001_failure.sql'),
    'CREATE TABLE should_rollback (id INTEGER); INSERT INTO missing_table (id) VALUES (1);',
  );

  assert.throws(() => applyMigrations(db, migrationsDir));
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'should_rollback'").get()?.count,
    0,
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()?.count, 0);
});
