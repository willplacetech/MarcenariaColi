import type { AppointmentStatus } from '../models/Appointment.js';

export interface AppointmentInput {
  title: string;
  customerId: string;
  scheduledAt: Date;
  notes: string;
  status: AppointmentStatus;
}

export function parseAppointmentInput(value: unknown): AppointmentInput | null {
  if (typeof value !== 'object' || value === null) return null;
  const input = value as Record<string, unknown>;
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const customerId = typeof input.customerId === 'string' ? input.customerId.trim() : '';
  const dateValue = input.scheduledAt;
  const scheduledAt = typeof dateValue === 'string' || dateValue instanceof Date
    ? new Date(dateValue)
    : new Date(Number.NaN);
  const status = input.status ?? 'scheduled';

  if (!title || !customerId || Number.isNaN(scheduledAt.getTime())) return null;
  if (!['scheduled', 'completed', 'cancelled'].includes(String(status))) return null;

  return {
    title,
    customerId,
    scheduledAt,
    notes: typeof input.notes === 'string' ? input.notes.trim() : '',
    status: status as AppointmentStatus,
  };
}

export function parseDateRange(fromValue: unknown, toValue: unknown): { from?: Date; to?: Date } | null {
  const from = typeof fromValue === 'string' ? fromValue.trim() : '';
  const to = typeof toValue === 'string' ? toValue.trim() : '';
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if ((!from && !to) || (from && !datePattern.test(from)) || (to && !datePattern.test(to))) return from || to ? null : {};

  const fromDate = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
  const toDate = to ? new Date(`${to}T23:59:59.999Z`) : undefined;
  if (fromDate && (Number.isNaN(fromDate.getTime()) || fromDate.toISOString().slice(0, 10) !== from)) return null;
  if (toDate && (Number.isNaN(toDate.getTime()) || toDate.toISOString().slice(0, 10) !== to)) return null;
  if (fromDate && toDate && fromDate > toDate) return null;

  return { ...(fromDate ? { from: fromDate } : {}), ...(toDate ? { to: toDate } : {}) };
}
