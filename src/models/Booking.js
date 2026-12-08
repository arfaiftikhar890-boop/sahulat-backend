import mongoose from 'mongoose';
const { Schema } = mongoose;

export const STATUSES = ['REQUESTED', 'ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];

const schema = new Schema({
  trackingNumber: { type: String, required: true, unique: true }, // SH-2026-0001
  customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  providerId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  categoryId: { type: Schema.Types.ObjectId, ref: 'ServiceCategory', required: true },
  description: { type: String, required: true, trim: true, maxlength: 1000 },
  address: { type: String, required: true, trim: true, maxlength: 300 },
  city: { type: String, required: true, trim: true },
  area: { type: String, required: true, trim: true },
  preferredDate: { type: Date, required: true },
  timeSlot: { type: String, required: true },
  notes: { type: String, maxlength: 500, default: '' },
  price: { type: Number, required: true, min: 0 },        // authoritative, set by the server
  status: { type: String, enum: STATUSES, default: 'REQUESTED', index: true },
  paymentStatus: { type: String, enum: ['UNPAID', 'PAID', 'REFUNDED'], default: 'UNPAID' },
  // "providerId|date|slot" while the job is active. The unique sparse index makes
  // double-booking a provider in the same slot impossible, even under concurrency.
  slotKey: { type: String },
  declinedBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  acceptedAt: Date, completedAt: Date, cancelledAt: Date,
  cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  cancelReason: String,
}, { timestamps: true });

schema.index({ slotKey: 1 }, { unique: true, sparse: true });
schema.index({ city: 1, area: 1, status: 1 });
schema.index({ categoryId: 1, status: 1 });
export default mongoose.model('Booking', schema);
