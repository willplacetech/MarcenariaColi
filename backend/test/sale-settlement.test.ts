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

import {
  isSaleEntryTransaction,
  legacyEntryPaidAt,
} from '../src/sales/settlement.js';

test('identifies legacy sale entry transactions for standardization', () => {
  assert.equal(isSaleEntryTransaction('Entrada 50% venda #12 - Cliente'), true);
  assert.equal(isSaleEntryTransaction('Parcela 1/2 venda #12 - Cliente'), false);
  assert.equal(isSaleEntryTransaction('Entrada avulsa'), false);
  const billedAt = new Date('2026-12-01T10:00:00.000Z');
  const dueDate = new Date('2026-12-01T00:00:00.000Z');
  assert.equal(legacyEntryPaidAt(billedAt, dueDate), billedAt);
  assert.equal(legacyEntryPaidAt(undefined, dueDate), dueDate);
});
