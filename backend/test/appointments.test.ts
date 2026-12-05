import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAppointmentInput, parseDateRange } from '../src/appointments/validation.js';

test('appointment input trims text and defaults to scheduled', () => {
  const result = parseAppointmentInput({
    title: '  Visita para orçamento  ',
    customerId: ' customer-1 ',
    scheduledAt: '2026-12-10T14:30:00.000Z',
  });

  assert.equal(result?.title, 'Visita para orçamento');
  assert.equal(result?.customerId, 'customer-1');
  assert.equal(result?.status, 'scheduled');
  assert.equal(result?.scheduledAt.toISOString(), '2026-12-10T14:30:00.000Z');
});

test('appointment input rejects missing required values and unsupported status', () => {
  assert.equal(parseAppointmentInput({ title: 'Visita', customerId: '', scheduledAt: '2026-12-10' }), null);
  assert.equal(parseAppointmentInput({ title: 'Visita', customerId: 'customer-1', scheduledAt: 'invalid' }), null);
  assert.equal(parseAppointmentInput({ title: 'Visita', customerId: 'customer-1', scheduledAt: '2026-12-10', status: 'pending' }), null);
});

test('date range includes whole dates and rejects invalid or reversed ranges', () => {
  const result = parseDateRange('2026-12-01', '2026-12-31');

  assert.equal(result?.from?.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(result?.to?.toISOString(), '2026-12-31T23:59:59.999Z');
  assert.equal(parseDateRange('2026-02-31', '2026-03-01'), null);
  assert.equal(parseDateRange('2026-12-20', '2026-12-01'), null);
});
