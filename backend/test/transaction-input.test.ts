import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTransactionUpdateInput } from '../src/finance/transaction-input.js';

test('transaction updates normalize text and parse a real calendar date', () => {
  const result = parseTransactionUpdateInput({
    type: 'payable',
    description: '  Compra de material  ',
    amountCents: 12550,
    dueDate: '2026-12-10',
    accountId: ' account-1 ',
    costCenterId: '',
    notes: '  Parcela  ',
    contactName: '  Fornecedor  ',
    customerId: '',
    paymentMethod: 'boleto',
  });

  assert.equal(result?.description, 'Compra de material');
  assert.equal(result?.amountCents, 12550);
  assert.equal(result?.dueDate.toISOString(), '2026-12-10T00:00:00.000Z');
  assert.equal(result?.accountId, 'account-1');
  assert.equal(result?.costCenterId, '');
  assert.equal(result?.notes, 'Parcela');
  assert.equal(result?.contactName, 'Fornecedor');
});

test('transaction updates reject invalid amounts, dates, types, and payment methods', () => {
  const valid = {
    type: 'receivable',
    description: 'Venda',
    amountCents: 10000,
    dueDate: '2026-12-10',
  };

  assert.equal(parseTransactionUpdateInput({ ...valid, amountCents: 0 }), null);
  assert.equal(parseTransactionUpdateInput({ ...valid, amountCents: 1.5 }), null);
  assert.equal(parseTransactionUpdateInput({ ...valid, dueDate: '2026-02-31' }), null);
  assert.equal(parseTransactionUpdateInput({ ...valid, type: 'other' }), null);
  assert.equal(parseTransactionUpdateInput({ ...valid, paymentMethod: 'crypto' }), null);
});
