const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createInvitationToken,
  hashInvitationToken,
  invitationBody,
  invitationExpiry,
  invitationLink,
} = require('../dist/releases.js');

test('invitation token is 32 random bytes and its hash is SHA-256 hex', () => {
  const first = createInvitationToken();
  const second = createInvitationToken();

  assert.equal(Buffer.from(first.token, 'base64url').length, 32);
  assert.equal(first.tokenHash, hashInvitationToken(first.token));
  assert.match(first.tokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(first.token, second.token);
});

test('invitation expiry uses the configured TTL', () => {
  const settings = { publicBaseUrl: 'https://portal.example', ttlHours: 168 };
  const now = new Date('2026-12-01T12:00:00.000Z');

  assert.equal(invitationExpiry(settings, now), '2026-12-08T12:00:00.000Z');
});

test('invitation link and body include the candidate name and link without compensation', () => {
  const settings = { publicBaseUrl: 'https://portal.example', ttlHours: 168 };
  const link = invitationLink(settings, 'token-value');
  const body = invitationBody('Ada', link, settings);

  assert.equal(link, 'https://portal.example/invite/token-value');
  assert.ok(body.includes('Hello Ada,'));
  assert.ok(body.includes(link));
  assert.ok(!body.toLowerCase().includes('compensation'));
});
