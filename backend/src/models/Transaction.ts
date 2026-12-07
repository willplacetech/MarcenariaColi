import { Schema, model } from 'mongoose';

export type TransactionType = 'receivable' | 'payable';
export type TransactionStatus = 'open' | 'paid' | 'cancelled';

export interface TransactionDocument {
  ownerId: string;
  customerId?: string;
  type: TransactionType;
  description: string;
  amountCents: number;
  dueDate: Date;
  status: TransactionStatus;
  notes?: string;
  accountId?: string;
  costCenterId?: string;
  contactName?: string;
  paymentMethod?: 'pix' | 'boleto' | 'transfer' | 'cash' | 'card' | 'other';
  recurrence?: 'none' | 'monthly' | 'yearly';
  recurrenceCount?: number;
  recurrenceIndex?: number;
  paidAt?: Date;
}

const transactionSchema = new Schema<TransactionDocument>({
  ownerId: { type: String, required: true, index: true }, customerId: { type: String, index: true },
  type: { type: String, enum: ['receivable', 'payable'], required: true },
  description: { type: String, required: true, trim: true },
  amountCents: { type: Number, required: true, min: 0 },
  dueDate: { type: Date, required: true },
  status: { type: String, enum: ['open', 'paid', 'cancelled'], default: 'open' },
  notes: String, accountId: String, costCenterId: String, contactName: String, paymentMethod: { type: String, enum: ['pix', 'boleto', 'transfer', 'cash', 'card', 'other'] }, recurrence: { type: String, enum: ['none', 'monthly', 'yearly'], default: 'none' },
  recurrenceCount: { type: Number, min: 1, max: 120 },
  recurrenceIndex: { type: Number, min: 1 },
  paidAt: Date,
}, { timestamps: true });

export const Transaction = model<TransactionDocument>('Transaction', transactionSchema);
