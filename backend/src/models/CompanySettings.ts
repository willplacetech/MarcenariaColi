import { Schema, model } from 'mongoose';

export interface CompanySettingsDocument {
  ownerId: string;
  legalName?: string;
  tradeName: string;
  document?: string;
  phone?: string;
  email?: string;
  address?: string;
  pixKey?: string;
  bankDetails?: string;
  quoteIntro?: string;
  quoteThanks?: string;
  warrantyText?: string;
  defaultPaymentTerms?: string;
  defaultDeliveryTime?: string;
  defaultQuoteValidityDays: number;
  generalNotes?: string;
  logoDataUrl?: string;
  openAiApiKeyEncrypted?: string;
  geminiApiKeyEncrypted?: string;
  aiProvider?: 'openai' | 'gemini';
  accountPlansInitialized?: boolean;
  costCentersInitialized?: boolean;
}

const companySettingsSchema = new Schema<CompanySettingsDocument>({
  ownerId: { type: String, required: true, unique: true }, tradeName: { type: String, default: 'Coli Marcenaria' },
  legalName: String, document: String, phone: String, email: String, address: String, pixKey: String, bankDetails: String,
  quoteIntro: String, quoteThanks: String, warrantyText: String, defaultPaymentTerms: String, defaultDeliveryTime: String,
  defaultQuoteValidityDays: { type: Number, default: 10 }, generalNotes: String, logoDataUrl: String,
  openAiApiKeyEncrypted: String, geminiApiKeyEncrypted: String,
  aiProvider: { type: String, enum: ['openai', 'gemini'], default: 'openai' },
  accountPlansInitialized: { type: Boolean, default: false },
  costCentersInitialized: { type: Boolean, default: false },
}, { timestamps: true });

export const CompanySettings = model<CompanySettingsDocument>('CompanySettings', companySettingsSchema);
