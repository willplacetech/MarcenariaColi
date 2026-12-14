import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeSaleSettlement } from '../src/sales/settlement.js';

test('billed sale with open installments shows the open balance', () => {
  const summary = summarizeSaleSettlement('billed', [
    { amountCents: 500000, status: 'paid' },
    { amountCents: 250000, status: 'paid' },
    { amountCents: 250000, status: 'open' },
  ]);
  assert.deepEqual(summary, {
    openBalanceCents: 250000,
    receivedCents: 750000,
    settled: false,
  });
});

test('billed sale is settled when every installment was paid', () => {
  const summary = summarizeSaleSettlement('billed', [
    { amountCents: 500000, status: 'paid' },
    { amountCents: 500000, status: 'paid' },
  ]);
  assert.deepEqual(summary, {
    openBalanceCents: 0,
    receivedCents: 1000000,
    settled: true,
  });
});

test('pending billing and cancelled-only sales are never settled', () => {
  assert.equal(summarizeSaleSettlement('pending_billing', []).settled, false);
  assert.equal(
    summarizeSaleSettlement('billed', [{ amountCents: 1000, status: 'cancelled' }]).settled,
    false,
  );
  assert.equal(summarizeSaleSettlement('billed', []).settled, false);
});
