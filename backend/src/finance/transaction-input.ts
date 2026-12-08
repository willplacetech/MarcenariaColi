import type { TransactionType } from '../models/Transaction.js';

export interface TransactionUpdateInput {
  type: TransactionType;
  description: string;
  amountCents: number;
  dueDate: Date;
  notes: string;
  accountId: string;
  costCenterId: string;
  contactName: string;
  customerId: string;
  paymentMethod?: 'pix' | 'boleto' | 'transfer' | 'cash' | 'card' | 'other';
}

const paymentMethods = ['pix', 'boleto', 'transfer', 'cash', 'card', 'other'];

export function parseTransactionUpdateInput(value: unknown): TransactionUpdateInput | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

  const input = value as Record<string, unknown>;
  const type = input.type;
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const amountCents = input.amountCents;
  const dueDate = input.dueDate;
  const date = typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
    ? new Date(`${dueDate}T00:00:00.000Z`)
    : new Date(Number.NaN);
  const isValidDate = !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === dueDate;
  const optionalStrings = ['notes', 'accountId', 'costCenterId', 'contactName', 'customerId'];
  if (optionalStrings.some((key) => input[key] !== undefined && typeof input[key] !== 'string')) return null;

  const paymentMethod = input.paymentMethod;
  if (
    (type !== 'receivable' && type !== 'payable') ||
    !description ||
    typeof amountCents !== 'number' ||
    !Number.isSafeInteger(amountCents) ||
    amountCents <= 0 ||
    !isValidDate ||
    (paymentMethod !== undefined && !paymentMethods.includes(String(paymentMethod)))
  ) return null;

  const optional = (key: string) => typeof input[key] === 'string' ? String(input[key]).trim() : '';
  return {
    type,
    description,
    amountCents,
    dueDate: date,
    notes: optional('notes'),
    accountId: optional('accountId'),
    costCenterId: optional('costCenterId'),
    contactName: optional('contactName'),
    customerId: optional('customerId'),
    ...(paymentMethod ? { paymentMethod: paymentMethod as TransactionUpdateInput['paymentMethod'] } : {}),
  };
}
