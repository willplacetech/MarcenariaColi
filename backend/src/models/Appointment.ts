import { Schema, model } from 'mongoose';

export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';

export interface AppointmentDocument {
  ownerId: string;
  customerId: string;
  customerName: string;
  title: string;
  scheduledAt: Date;
  notes?: string;
  status: AppointmentStatus;
}

const appointmentSchema = new Schema<AppointmentDocument>({
  ownerId: { type: String, required: true, index: true },
  customerId: { type: String, required: true, index: true },
  customerName: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true },
  scheduledAt: { type: Date, required: true, index: true },
  notes: { type: String, trim: true },
  status: { type: String, enum: ['scheduled', 'completed', 'cancelled'], default: 'scheduled' },
}, { timestamps: true });

appointmentSchema.index({ ownerId: 1, scheduledAt: 1 });
export const Appointment = model<AppointmentDocument>('Appointment', appointmentSchema);
