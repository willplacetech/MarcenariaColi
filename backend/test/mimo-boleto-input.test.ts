import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mimoBoletoDuplicateFilter,
  parseMimoBoletoInput,
} from '../src/finance/mimo-boleto-input.js';

const base = {
  description: 'ODERCO DISTRIBUIDORA DE ELETRÔNICOS LTDA',
  amount: 478,
  dueDate: '2026-12-08',
  contactName: 'ODERCO DISTRIBUIDORA DE ELETRÔNICOS LTDA',
  notes: 'Doc. 00054293-1',
};

test('defaults to payable for supplier boletos captured by Mimo', () => {
  const input = parseMimoBoletoInput(base);
  assert.equal(input.type, 'payable');
  assert.equal(input.amountCents, 47800);
  assert.equal(input.dueDate.toISOString(), '2026-12-08T00:00:00.000Z');
  assert.equal(input.paymentMethod, 'boleto');
});

test('accepts receivable boletos, including the pt-BR alias', () => {
  assert.equal(parseMimoBoletoInput({ ...base, type: 'receivable' }).type, 'receivable');
  assert.equal(parseMimoBoletoInput({ ...base, type: 'a_receber' }).type, 'receivable');
  assert.equal(parseMimoBoletoInput({ ...base, type: 'a_pagar' }).type, 'payable');
  assert.throws(() => parseMimoBoletoInput({ ...base, type: 'outro' }), RangeError);
});

test('rejects invalid amount and impossible due dates', () => {
  assert.throws(() => parseMimoBoletoInput({ ...base, amount: 0 }), RangeError);
  assert.throws(() => parseMimoBoletoInput({ ...base, dueDate: '2026-02-30' }), RangeError);
  assert.throws(() => parseMimoBoletoInput({ ...base, dueDate: '08/12/2026' }), RangeError);
  assert.equal(parseMimoBoletoInput({ ...base, amount: undefined, amountCents: 12345 }).amountCents, 12345);
});

test('duplicate filter matches owner, type, description, amount and due date', () => {
  const input = parseMimoBoletoInput(base);
  assert.deepEqual(mimoBoletoDuplicateFilter('owner-1', input), {
    ownerId: 'owner-1',
    type: 'payable',
    description: base.description,
    amountCents: 47800,
    dueDate: new Date('2026-12-08T00:00:00.000Z'),
  });
});
