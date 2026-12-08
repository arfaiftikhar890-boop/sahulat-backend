import mongoose from 'mongoose';
const { Schema } = mongoose;

const schema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  providerId: { type: Schema.Types.ObjectId, ref: 'User' },
  bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
  amount: { type: Number, required: true, min: 1 },
  method: { type: String, enum: ['WALLET'], default: 'WALLET' },
  status: { type: String, enum: ['PENDING', 'SUCCESSFUL', 'FAILED', 'REFUNDED'], default: 'PENDING' },
  idempotencyKey: { type: String, required: true },
  receiptNumber: { type: String },
  transactionRef: String,
  // Set to the bookingId while the payment is SUCCESSFUL. Unique+sparse => a booking can
  // never have two live successful payments (duplicate-payment guard).
  activeKey: { type: String },
  paidAt: Date, refundedAt: Date,
}, { timestamps: true });

schema.index({ customerId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ activeKey: 1 }, { unique: true, sparse: true });
schema.index({ receiptNumber: 1 }, { unique: true, sparse: true });
schema.index({ providerId: 1, status: 1 });
export default mongoose.model('Payment', schema);
