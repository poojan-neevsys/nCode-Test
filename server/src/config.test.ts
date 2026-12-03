import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { loadConfig } from './config';

test('loadConfig uses the default port and database path', () => {
  const config = loadConfig({});

  assert.equal(config.port, 3000);
  assert.equal(config.databasePath, path.resolve('data/portal.db'));
});

test('loadConfig reads and validates environment overrides', () => {
  const config = loadConfig({ PORT: '4321', DATABASE_PATH: '/tmp/portal-test.db' });

  assert.equal(config.port, 4321);
  assert.equal(config.databasePath, '/tmp/portal-test.db');
  assert.throws(() => loadConfig({ PORT: 'not-a-port' }), /PORT must be an integer/);
});
