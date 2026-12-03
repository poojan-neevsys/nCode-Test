const test = require('node:test');
const assert = require('node:assert/strict');
const { renderOfferVersionPdf, versionFooter } = require('../dist/version-pdf.js');

const version = {
  number: 3,
  status: 'current',
  releasedAt: '2026-12-03T12:00:00.000Z',
  terms: {
    firstName: 'Ada',
    lastName: 'Lovelace',
    jobTitle: 'Engineer',
    department: 'Research',
    requisitionNumber: null,
    joiningDate: '2027-01-15',
    managerName: 'Grace Hopper',
    compensation: { annualAmount: '120000.00', currency: 'USD' },
  },
  letterText: 'Dear Ada, this is your offer letter.',
};

test('versionFooter formats the snapshot number and release date', () => {
  assert.equal(versionFooter(version), 'Version 3, released 2026-12-03');
});

test('renderOfferVersionPdf returns a PDF buffer', async () => {
  const pdf = await renderOfferVersionPdf(version);
  assert.equal(Buffer.isBuffer(pdf), true);
  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
});
