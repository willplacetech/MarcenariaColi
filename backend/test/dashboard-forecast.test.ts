import assert from 'node:assert/strict';
import test from 'node:test';
import { buildForecastSeries } from '../src/dashboard/forecast.js';
import { buildMonthlyCashFlowSeries } from '../src/dashboard/monthly-cash-flow.js';

test('builds a 30-day forecast with daily totals and zero-value days', () => {
  const forecast = buildForecastSeries(new Date(Date.UTC(2026, 11, 5)), [
    { _id: { date: '2026-12-05', type: 'receivable' }, total: 25000 },
    { _id: { date: '2026-12-05', type: 'receivable' }, total: 5000 },
    { _id: { date: '2026-12-05', type: 'payable' }, total: 10000 },
    { _id: { date: '2026-12-12', type: 'payable' }, total: 7000 },
    { _id: { date: '2027-01-03', type: 'receivable' }, total: 4000 },
    { _id: { date: '2027-01-04', type: 'receivable' }, total: 9000 },
  ]);

  assert.equal(forecast.length, 30);
  assert.deepEqual(forecast[0], {
    date: '2026-12-05',
    receivableCents: 30000,
    payableCents: 10000,
  });
  assert.deepEqual(forecast[1], {
    date: '2026-12-06',
    receivableCents: 0,
    payableCents: 0,
  });
  assert.deepEqual(forecast[7], {
    date: '2026-12-12',
    receivableCents: 0,
    payableCents: 7000,
  });
  assert.deepEqual(forecast[29], {
    date: '2027-01-03',
    receivableCents: 4000,
    payableCents: 0,
  });
});

test('builds monthly cash flow for realized and forecast transactions', () => {
  const series = buildMonthlyCashFlowSeries(
    new Date('2026-12-05T00:00:00.000Z'),
    [
      { _id: { date: '2026-12-05', type: 'receivable' }, total: 25000 },
      { _id: { date: '2026-12-05', type: 'payable' }, total: 10000 },
      { _id: { date: '2026-11-30', type: 'receivable' }, total: 5000 },
    ],
    [
      { _id: { date: '2026-12-12', type: 'receivable' }, total: 8000 },
      { _id: { date: '2026-12-12', type: 'payable' }, total: 3000 },
      { _id: { date: '2027-01-01', type: 'payable' }, total: 4000 },
    ],
  );

  assert.equal(series.length, 31);
  assert.deepEqual(series[4], {
    date: '2026-12-05',
    realizedReceivableCents: 25000,
    realizedPayableCents: 10000,
    forecastReceivableCents: 0,
    forecastPayableCents: 0,
  });
  assert.deepEqual(series[11], {
    date: '2026-12-12',
    realizedReceivableCents: 0,
    realizedPayableCents: 0,
    forecastReceivableCents: 8000,
    forecastPayableCents: 3000,
  });
  assert.equal(series[30].forecastPayableCents, 0);
});

test('returns 29 days for leap-year February', () => {
  const series = buildMonthlyCashFlowSeries(new Date('2028-02-01T00:00:00.000Z'), [], []);

  assert.equal(series.length, 29);
  assert.equal(series[28].date, '2028-02-29');
});

test('overdue open accounts enter the 30-day forecast on the first day', () => {
  const forecast = buildForecastSeries(new Date(Date.UTC(2026, 11, 11)), [
    { _id: { date: '2026-11-20', type: 'payable' }, total: 47800 },
    { _id: { date: '2026-12-01', type: 'receivable' }, total: 100000 },
    { _id: { date: '2026-12-20', type: 'payable' }, total: 5000 },
  ]);
  assert.deepEqual(forecast[0], {
    date: '2026-12-11',
    receivableCents: 100000,
    payableCents: 47800,
  });
  assert.equal(forecast[9].payableCents, 5000);
});

test('overdue forecast enters the monthly cash flow on the reference day', () => {
  const series = buildMonthlyCashFlowSeries(
    new Date('2026-12-11T00:00:00.000Z'),
    [],
    [
      { _id: { date: '2026-11-20', type: 'payable' }, total: 47800 },
      { _id: { date: '2026-12-01', type: 'receivable' }, total: 100000 },
      { _id: { date: '2026-12-20', type: 'payable' }, total: 5000 },
      { _id: { date: '2027-01-05', type: 'payable' }, total: 9000 },
    ],
  );
  assert.equal(series[10].date, '2026-12-11');
  assert.equal(series[10].forecastPayableCents, 47800);
  assert.equal(series[10].forecastReceivableCents, 100000);
  assert.equal(series[19].forecastPayableCents, 5000);
  assert.equal(
    series.reduce((total, day) => total + day.forecastPayableCents, 0),
    52800,
  );
});
