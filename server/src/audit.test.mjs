import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addAuditEntry, listAuditEntries } from '../dist/audit.js';

function makeDb({ rows = [] } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        run(...args) {
          calls.push({ sql, args });
        },
        all(...args) {
          calls.push({ sql, args });
          return rows;
        },
      };
    },
  };
}

test('does not insert an updated entry with no changed fields', () => {
  const db = makeDb();

  addAuditEntry(db, {
    entityType: 'offer',
    entityId: '42',
    action: 'updated',
    actor: 'hr_admin',
    changes: [],
  });

  assert.equal(db.calls.length, 0);
});

test('inserts a changed entry with its values and a null default offer version', () => {
  const db = makeDb();

  addAuditEntry(db, {
    entityType: 'offer',
    entityId: '42',
    action: 'updated',
    actor: 'hr_admin',
    changes: [{ field: 'salary', oldValue: 100, newValue: 120 }],
  });

  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].sql, /INSERT INTO audit_log/);
  assert.equal(db.calls[0].args[0], 'offer');
  assert.equal(db.calls[0].args[1], '42');
  assert.equal(db.calls[0].args[4], null);
  assert.deepEqual(JSON.parse(db.calls[0].args[5]), [
    { field: 'salary', oldValue: 100, newValue: 120 },
  ]);
});

test('reads newest first and omits field values when they are not allowed', () => {
  const db = makeDb({
    rows: [
      {
        id: 2,
        entity_type: 'offer',
        entity_id: '42',
        action: 'updated',
        actor: 'hr_admin',
        occurred_at: '2026-01-02T00:00:00.000Z',
        offer_version: null,
        changes: JSON.stringify([{ field: 'salary', oldValue: 100, newValue: 120 }]),
      },
    ],
  });

  const entries = listAuditEntries(db, 'offer', '42', { includeValues: false });

  assert.match(db.calls[0].sql, /ORDER BY id DESC/);
  assert.equal(db.calls[0].args[0], 'offer');
  assert.equal(db.calls[0].args[1], '42');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].changes, [{ field: 'salary' }]);
});
