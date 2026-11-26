import { Schema, model } from 'mongoose';

export type CustomerType = 'individual' | 'company';
export interface CustomerDocument {
  ownerId: string;
  type: CustomerType;
  name: string;
  document?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  zipCode?: string;
  address?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  notes?: string;
}

const customerSchema = new Schema<CustomerDocument>({
  ownerId: { type: String, required: true, index: true },
  type: { type: String, enum: ['individual', 'company'], default: 'individual' },
  name: { type: String, required: true, trim: true },
  document: { type: String, trim: true }, phone: String, whatsapp: String, email: String,
  zipCode: String, address: String, number: String, complement: String, neighborhood: String,
  city: String, state: String, notes: String,
}, { timestamps: true });

customerSchema.index({ ownerId: 1, name: 1 });
export const Customer = model<CustomerDocument>('Customer', customerSchema);
