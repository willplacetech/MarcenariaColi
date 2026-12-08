import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInstallments,
  createRecurringInstallments,
} from '../src/finance/installments.js';

test('divides saldo in exact cents and starts each installment on the same day', () => {
  const installments = createInstallments(
    1000,
    3,
    new Date('2026-01-15T00:00:00.000Z')
  );

  assert.deepEqual(
    installments.map((item) => item.amountCents),
    [334, 333, 333]
  );
  assert.deepEqual(
    installments.map((item) => item.dueDate.toISOString().slice(0, 10)),
    ['2026-01-15', '2026-02-15', '2026-03-15']
  );
  assert.equal(
    installments.reduce((total, item) => total + item.amountCents, 0),
    1000
  );
});

test('clamps month-end dates without drifting later installments', () => {
  const installments = createInstallments(
    300,
    3,
    new Date('2026-01-31T00:00:00.000Z')
  );

  assert.deepEqual(
    installments.map((item) => item.dueDate.toISOString().slice(0, 10)),
    ['2026-01-31', '2026-02-28', '2026-03-31']
  );
});

test('rejects invalid installment inputs', () => {
  assert.throws(() => createInstallments(100, 0, new Date()), RangeError);
  assert.throws(() => createInstallments(100, 121, new Date()), RangeError);
  assert.throws(() => createInstallments(0, 1, new Date()), RangeError);
});

test('creates complete monthly fixed account schedules', () => {
  const installments = createRecurringInstallments(
    25990,
    12,
    new Date('2026-01-31T00:00:00.000Z'),
    'monthly'
  );

  assert.equal(installments.length, 12);
  assert.equal(
    installments.every((item) => item.amountCents === 25990),
    true
  );
  assert.equal(
    installments[0].dueDate.toISOString().slice(0, 10),
    '2026-01-31'
  );
  assert.equal(
    installments[1].dueDate.toISOString().slice(0, 10),
    '2026-02-28'
  );
  assert.equal(
    installments[11].dueDate.toISOString().slice(0, 10),
    '2026-12-31'
  );
});

test('creates complete annual fixed account schedules', () => {
  const installments = createRecurringInstallments(
    120000,
    3,
    new Date('2028-02-29T00:00:00.000Z'),
    'yearly'
  );

  assert.deepEqual(
    installments.map((item) => item.dueDate.toISOString().slice(0, 10)),
    ['2028-02-29', '2029-02-28', '2030-02-28']
  );
});
