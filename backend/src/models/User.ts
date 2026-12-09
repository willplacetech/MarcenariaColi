import { Schema, model } from 'mongoose';
export type UserRole = 'admin' | 'operator';
export interface UserDocument { name: string; email: string; passwordHash: string; role: UserRole; sharedOwnerId?: string; }
const userSchema = new Schema<UserDocument>({ name: { type: String, required: true, trim: true }, email: { type: String, required: true, unique: true, lowercase: true, trim: true }, passwordHash: { type: String, required: true }, role: { type: String, enum: ['admin', 'operator'], default: 'admin' }, sharedOwnerId: { type: String, trim: true } }, { timestamps: true });
export const User = model<UserDocument>('User', userSchema);
