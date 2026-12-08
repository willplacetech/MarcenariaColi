import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoletoInputContent } from '../src/finance/boleto-input.js';
import { createInstallments, createRecurringInstallments, splitSalePayment } from '../src/finance/installments.js';

test('prepares PDF boleto files and preserves image support', () => {
  const pdfDataUrl = `data:application/pdf;base64,${Buffer.from('%PDF-1.7').toString('base64')}`;
  const imageDataUrl = `data:image/png;base64,${Buffer.from('image').toString('base64')}`;
  const oversizedPdfDataUrl = `data:application/pdf;base64,${Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64')}`;

  assert.deepEqual(createBoletoInputContent(pdfDataUrl), {
    type: 'input_file',
    filename: 'boleto.pdf',
    file_data: pdfDataUrl,
    detail: 'high',
  });
  assert.deepEqual(createBoletoInputContent(imageDataUrl), {
    type: 'input_image',
    image_url: imageDataUrl,
    detail: 'original',
  });
  assert.throws(() => createBoletoInputContent('data:text/plain;base64,Zm9v'), RangeError);
  assert.throws(() => createBoletoInputContent(oversizedPdfDataUrl), /no máximo 10 MB/);
});

test('splits a sale total in half while preserving every cent', () => {
  assert.deepEqual(splitSalePayment(10001), {
    downPaymentCents: 5001,
    balanceDueCents: 5000,
  });
  assert.throws(() => splitSalePayment(0), RangeError);
  assert.throws(() => splitSalePayment(1), RangeError);
  assert.throws(() => splitSalePayment(Number.MAX_SAFE_INTEGER + 1), RangeError);
});

test('divides saldo in exact cents and starts each installment on the same day', () => {
  const installments = createInstallments(1000, 3, new Date('2026-01-15T00:00:00.000Z'));

  assert.deepEqual(installments.map(item => item.amountCents), [334, 333, 333]);
  assert.deepEqual(installments.map(item => item.dueDate.toISOString().slice(0, 10)), [
    '2026-01-15',
    '2026-02-15',
    '2026-03-15',
  ]);
  assert.equal(installments.reduce((total, item) => total + item.amountCents, 0), 1000);
});

test('clamps month-end dates without drifting later installments', () => {
  const installments = createInstallments(300, 3, new Date('2026-01-31T00:00:00.000Z'));

  assert.deepEqual(installments.map(item => item.dueDate.toISOString().slice(0, 10)), [
    '2026-01-31',
    '2026-02-28',
    '2026-03-31',
  ]);
});

test('rejects invalid installment inputs', () => {
  assert.throws(() => createInstallments(100, 0, new Date()), RangeError);
  assert.throws(() => createInstallments(100, 121, new Date()), RangeError);
  assert.throws(() => createInstallments(0, 1, new Date()), RangeError);
});

test('creates complete monthly fixed account schedules', () => {
  const installments = createRecurringInstallments(25990, 12, new Date('2026-01-31T00:00:00.000Z'), 'monthly');

  assert.equal(installments.length, 12);
  assert.equal(installments.every(item => item.amountCents === 25990), true);
  assert.equal(installments[0].dueDate.toISOString().slice(0, 10), '2026-01-31');
  assert.equal(installments[1].dueDate.toISOString().slice(0, 10), '2026-02-28');
  assert.equal(installments[11].dueDate.toISOString().slice(0, 10), '2026-12-31');
});

test('creates complete annual fixed account schedules', () => {
  const installments = createRecurringInstallments(120000, 3, new Date('2028-02-29T00:00:00.000Z'), 'yearly');

  assert.deepEqual(installments.map(item => item.dueDate.toISOString().slice(0, 10)), [
    '2028-02-29',
    '2029-02-28',
    '2030-02-28',
  ]);
});
