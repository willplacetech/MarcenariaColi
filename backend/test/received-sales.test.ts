import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeReceivedSales } from '../src/dashboard/received-sales.js';

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`);

test('vendas soma só o recebido: orçamento parcial + serviço quitado = 5.650', () => {
  // Cenário relatado: orçamento de R$ 11.800 com R$ 4.000 recebidos e
  // R$ 7.800 ainda a receber, mais outro serviço de R$ 1.650 já recebido.
  const summary = summarizeReceivedSales(
    [
      { type: 'receivable', status: 'paid', amountCents: 400_000, paidAt: day('2026-12-10') },
      { type: 'receivable', status: 'open', amountCents: 780_000, paidAt: null },
      { type: 'receivable', status: 'paid', amountCents: 165_000, paidAt: day('2026-12-12') },
    ],
    { from: day('2026-12-01'), to: day('2026-12-31') },
    {
      start30: day('2026-11-15'),
      start60: day('2026-10-16'),
      start90: day('2026-09-16'),
      end: day('2026-12-14'),
    },
  );
  assert.equal(summary.periodCents, 565_000);
  assert.equal(summary.days30Cents, 565_000);
  assert.equal(summary.days60Cents, 565_000);
  assert.equal(summary.days90Cents, 565_000);
});

test('ignora a pagar, cancelado, sem baixa e fora do período/janela', () => {
  const summary = summarizeReceivedSales(
    [
      { type: 'payable', status: 'paid', amountCents: 90_000, paidAt: day('2026-12-10') },
      { type: 'receivable', status: 'cancelled', amountCents: 70_000, paidAt: day('2026-12-10') },
      { type: 'receivable', status: 'paid', amountCents: 60_000, paidAt: null },
      // Recebido antes do período, mas dentro dos últimos 90 dias.
      { type: 'receivable', status: 'paid', amountCents: 50_000, paidAt: day('2026-11-20') },
      // Recebido há mais de 90 dias: fora de tudo.
      { type: 'receivable', status: 'paid', amountCents: 40_000, paidAt: day('2026-08-01') },
    ],
    { from: day('2026-12-01'), to: day('2026-12-31') },
    {
      start30: day('2026-11-15'),
      start60: day('2026-10-16'),
      start90: day('2026-09-16'),
      end: day('2026-12-14'),
    },
  );
  assert.deepEqual(summary, {
    periodCents: 0,
    days30Cents: 50_000,
    days60Cents: 50_000,
    days90Cents: 50_000,
  });
});
