import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withTransaction } from '../dist/db.js';

function makeDb() {
  const statements = [];
  return {
    statements,
    exec(statement) {
      statements.push(statement);
    },
  };
}

test('commits a successful transaction', () => {
  const db = makeDb();
  let changeRan = false;

  withTransaction(db, () => {
    changeRan = true;
  });

  assert.equal(changeRan, true);
  assert.deepEqual(db.statements, ['BEGIN', 'COMMIT']);
});

test('rolls back and rethrows when a transaction callback fails', () => {
  const db = makeDb();
  const failure = new Error('audit write failed');

  assert.throws(
    () => withTransaction(db, () => {
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.deepEqual(db.statements, ['BEGIN', 'ROLLBACK']);
});
