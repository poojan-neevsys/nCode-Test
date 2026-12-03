const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { requireCandidateSession } = require('../dist/candidate.js');

function invokeMiddleware({ cookie, session }) {
  let queriedHash;
  const db = {
    prepare(sql) {
      assert.match(sql, /candidate_sessions\.session_hash = \?/);
      return {
        get(hash) {
          queriedHash = hash;
          return session;
        },
      };
    },
  };
  const req = { headers: { cookie } };
  const res = {
    locals: {},
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  let nextCalled = false;
  requireCandidateSession(db)(req, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled, queriedHash };
}

test('candidate session middleware rejects a missing cookie with the required response', () => {
  const result = invokeMiddleware({ cookie: undefined, session: undefined });
  assert.equal(result.res.statusCode, 401);
  assert.equal(result.res.body.error, 'UNAUTHENTICATED');
  assert.equal(result.nextCalled, false);
});

test('candidate session middleware rejects an expired session', () => {
  const result = invokeMiddleware({
    cookie: 'candidate_session=session-id',
    session: { offer_id: 12, expires_at: '2000-01-01T00:00:00.000Z', first_name: 'Ari' },
  });
  assert.equal(result.res.statusCode, 401);
  assert.equal(result.res.body.error, 'UNAUTHENTICATED');
  assert.equal(result.nextCalled, false);
});

test('candidate session middleware accepts a valid session and exposes only its candidate details', () => {
  const sessionId = 'session-id';
  const expectedHash = crypto.createHash('sha256').update(sessionId, 'utf8').digest('hex');
  const result = invokeMiddleware({
    cookie: `candidate_session=${sessionId}`,
    session: { offer_id: 12, expires_at: new Date(Date.now() + 60_000).toISOString(), first_name: 'Ari' },
  });
  assert.equal(result.queriedHash, expectedHash);
  assert.equal(result.nextCalled, true);
  assert.equal(result.res.locals.candidate.offerId, 12);
  assert.equal(result.res.locals.candidate.firstName, 'Ari');
});
