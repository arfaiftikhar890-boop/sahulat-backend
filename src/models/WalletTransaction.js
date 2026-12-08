import mongoose from 'mongoose';
const { Schema } = mongoose;

const schema = new Schema({
  walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: ['CREDIT', 'DEBIT'], required: true },
  amount: { type: Number, required: true, min: 1 },
  balanceAfter: { type: Number, required: true },
  reason: { type: String, enum: ['WELCOME_BONUS', 'BOOKING_PAYMENT', 'REFUND', 'ADMIN_TOPUP', 'SEED'], required: true },
  reference: { type: String, required: true, unique: true },
  bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
  paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
}, { timestamps: { createdAt: true, updatedAt: false } });
schema.index({ userId: 1, createdAt: -1 });

// IMMUTABLE LEDGER: rows can be inserted, never changed or removed.
const blocked = ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete', 'deleteOne', 'deleteMany'];
schema.pre(blocked, function () { throw new Error('Wallet ledger is immutable'); });
schema.pre('save', function () { if (!this.isNew) throw new Error('Wallet ledger is immutable'); });

export default mongoose.model('WalletTransaction', schema);
