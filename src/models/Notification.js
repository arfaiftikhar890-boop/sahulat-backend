import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true }, titleUr: String,
  message: { type: String, required: true }, messageUr: String,
  type: { type: String, enum: ['BOOKING', 'PAYMENT', 'PROVIDER', 'SYSTEM'], default: 'SYSTEM' },
  bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
  isRead: { type: Boolean, default: false },
}, { timestamps: { createdAt: true, updatedAt: false } });
schema.index({ userId: 1, isRead: 1, createdAt: -1 });
export default mongoose.model('Notification', schema);
