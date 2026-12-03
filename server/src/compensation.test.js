const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  decryptCompensation,
  encryptCompensation,
  validateCompensation,
} = require('../dist/compensation.js');

const key = Buffer.alloc(32, 7);

test('validateCompensation accepts inclusive amount boundaries and supported currencies', () => {
  for (const [annualAmount, currency] of [[1, 'USD'], [100000000, 'INR']]) {
    const result = validateCompensation({ annualAmount, currency });
    assert.deepEqual(result.errors, {});
    assert.deepEqual(result.value, { annualAmount, currency });
  }
});

test('validateCompensation reports errors for invalid amounts and currencies', () => {
  for (const annualAmount of [0, -1, 100000001, 1.5, '85000']) {
    const result = validateCompensation({ annualAmount, currency: 'USD' });
    assert.equal(typeof result.errors.annualAmount, 'string');
    assert.equal(result.value, undefined);
  }

  const result = validateCompensation({ annualAmount: 85000, currency: 'EUR' });
  assert.equal(typeof result.errors.currency, 'string');
  assert.equal(result.value, undefined);
});

test('encryptCompensation hides values and uses a fresh IV for each save', () => {
  const value = { annualAmount: 85000, currency: 'USD' };
  const first = encryptCompensation(key, value);
  const second = encryptCompensation(key, value);

  assert.notEqual(first, second);
  assert.equal(first.includes('85000'), false);
  assert.equal(first.includes('USD'), false);
  assert.deepEqual(decryptCompensation(key, first), value);
  assert.deepEqual(decryptCompensation(key, second), value);
});
