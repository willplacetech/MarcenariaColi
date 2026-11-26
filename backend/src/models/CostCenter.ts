import { Schema, model } from 'mongoose';

export interface CostCenterDocument { ownerId: string; name: string; code: string; active: boolean; }
const costCenterSchema = new Schema<CostCenterDocument>({ ownerId: { type: String, required: true, index: true }, name: { type: String, required: true, trim: true }, code: { type: String, required: true, trim: true }, active: { type: Boolean, default: true } }, { timestamps: true });
costCenterSchema.index({ ownerId: 1, code: 1 }, { unique: true });
export const CostCenter = model<CostCenterDocument>('CostCenter', costCenterSchema);
