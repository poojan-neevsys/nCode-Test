const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateOffer, localToday } = require('../dist/offers.js');

function dbWithoutManagers() {
  return {
    prepare() {
      return { get() { return undefined; } };
    },
  };
}

function validInput(overrides = {}) {
  return {
    firstName: '  Ada  ',
    lastName: 'Lovelace',
    email: ' ada@example.com ',
    phone: '',
    joiningDate: '',
    managerId: null,
    ...overrides,
  };
}

test('validateOffer trims required text and accepts omitted optional values', () => {
  const result = validateOffer(validInput(), dbWithoutManagers());
  assert.deepEqual(result.errors, {});
  assert.equal(result.values.firstName, 'Ada');
  assert.equal(result.values.email, 'ada@example.com');
  assert.equal(result.values.phone, null);
  assert.equal(result.values.joiningDate, null);
});

test('validateOffer accepts today as a joining date', () => {
  const result = validateOffer(validInput({ joiningDate: localToday() }), dbWithoutManagers());
  assert.equal(result.errors.joiningDate, undefined);
  assert.equal(result.values.joiningDate, localToday());
});

test('validateOffer rejects tabs in phone numbers rather than normalizing them as spaces', () => {
  const result = validateOffer(validInput({ phone: '123\t456789' }), dbWithoutManagers());
  assert.equal(typeof result.errors.phone, 'string');
});
