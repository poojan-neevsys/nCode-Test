import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffFields, saveWithAudit } from '../dist/audited-change.js';

function makeDb({ failAudit = false } = {}) {
  const statements = [];
  const auditCalls = [];
  return {
    statements,
    auditCalls,
    exec(statement) {
      statements.push(statement);
    },
    prepare(sql) {
      return {
        run(...args) {
          if (failAudit) {
            throw new Error('audit write failed');
          }
          auditCalls.push({ sql, args });
        },
      };
    },
  };
}

test('diffFields includes only changed fields and their before and after values', () => {
  const changes = diffFields(
    { title: 'Draft', salary: 100 },
    { title: 'Revised', salary: 100 },
  );

  assert.deepEqual(changes, [
    { field: 'title', oldValue: 'Draft', newValue: 'Revised' },
  ]);
});

test('saveWithAudit writes the change and audit entry in one transaction', () => {
  const db = makeDb();
  const result = saveWithAudit({
    db,
    entityType: 'offer',
    entityId: (value) => String(value.id),
    actor: 'hr_admin',
    before: { title: 'Draft', salary: 100 },
    after: { title: 'Revised', salary: 100 },
    write: () => ({ id: 42 }),
  });

  assert.equal(result.id, 42);
  assert.deepEqual(db.statements, ['BEGIN', 'COMMIT']);
  assert.equal(db.auditCalls.length, 1);
  assert.match(db.auditCalls[0].sql, /INSERT INTO audit_log/);
  assert.deepEqual(JSON.parse(db.auditCalls[0].args[5]), [
    { field: 'title', oldValue: 'Draft', newValue: 'Revised' },
  ]);
});

test('saveWithAudit rolls back and rethrows when the audit insert fails', () => {
  const db = makeDb({ failAudit: true });
  let writeRan = false;

  assert.throws(
    () => saveWithAudit({
      db,
      entityType: 'offer',
      entityId: () => '42',
      actor: 'hr_admin',
      before: null,
      after: { title: 'Draft' },
      write: () => {
        writeRan = true;
        return { id: 42 };
      },
    }),
    /audit write failed/,
  );

  assert.equal(writeRan, true);
  assert.deepEqual(db.statements, ['BEGIN', 'ROLLBACK']);
});
