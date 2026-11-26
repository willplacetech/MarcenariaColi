import { Schema, model } from 'mongoose';

export type AccountNature = 'income' | 'expense';
export interface AccountPlanDocument { ownerId: string; name: string; code: string; nature: AccountNature; active: boolean; }
const accountPlanSchema = new Schema<AccountPlanDocument>({ ownerId: { type: String, required: true, index: true }, name: { type: String, required: true, trim: true }, code: { type: String, required: true, trim: true }, nature: { type: String, enum: ['income', 'expense'], required: true }, active: { type: Boolean, default: true } }, { timestamps: true });
accountPlanSchema.index({ ownerId: 1, code: 1 }, { unique: true });
export const AccountPlan = model<AccountPlanDocument>('AccountPlan', accountPlanSchema);
