import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireStaffRole } from './auth';
import { canUseRoute, pagesForRole, ROLES } from './permissions';

test('all valid roles can use GET /api/me', () => {
  for (const role of ROLES) {
    assert.equal(canUseRoute(role, 'GET /api/me'), true);
  }
});

test('routes absent from the permission map are denied to every role', () => {
  for (const role of ROLES) {
    assert.equal(canUseRoute(role, 'GET /api/unlisted'), false);
  }
});

test('pages for every valid role include home', () => {
  for (const role of ROLES) {
    assert.equal(pagesForRole(role).includes('/'), true);
  }
});

test('missing role returns 401 and does not continue', () => {
  let statusCode: number | undefined;
  let body: unknown;
  let continued = false;
  const middleware = requireStaffRole('GET /api/me');
  const req = { get: () => undefined } as never;
  const res = {
    locals: {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as never;

  middleware(req, res, () => {
    continued = true;
  });

  assert.equal(statusCode, 401);
  assert.deepEqual(body, { error: 'UNAUTHENTICATED' });
  assert.equal(continued, false);
});

test('valid role on an unlisted route returns 403 and does not continue', () => {
  let statusCode: number | undefined;
  let body: unknown;
  let continued = false;
  const middleware = requireStaffRole('GET /api/unlisted');
  const req = { get: () => 'approver' } as never;
  const res = {
    locals: {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as never;

  middleware(req, res, () => {
    continued = true;
  });

  assert.equal(statusCode, 403);
  assert.deepEqual(body, { error: 'FORBIDDEN' });
  assert.equal(continued, false);
});
