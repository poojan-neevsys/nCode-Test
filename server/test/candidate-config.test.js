const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../dist/config.js');

const validEnv = {
  NODE_ENV: 'test',
  COMPENSATION_KEY: Buffer.alloc(32, 1).toString('base64'),
  NOTIFY_TRANSPORT: 'dev',
};

test('candidate session duration defaults to eight hours', () => {
  const config = loadConfig({ ...validEnv });
  assert.equal(config.candidateSessionHours, 8);
});

test('candidate session duration uses the configured positive whole number of hours', () => {
  const config = loadConfig({ ...validEnv, CANDIDATE_SESSION_HOURS: '12' });
  assert.equal(config.candidateSessionHours, 12);
});

test('candidate session duration rejects non-positive or fractional values', () => {
  for (const value of ['0', '-1', '1.5']) {
    assert.throws(
      () => loadConfig({ ...validEnv, CANDIDATE_SESSION_HOURS: value }),
      /CANDIDATE_SESSION_HOURS must be a positive whole number of hours/,
    );
  }
});
