import mongoose from 'mongoose';
const { Schema } = mongoose;

const schema = new Schema({
  bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
  fromStatus: { type: String, default: null },
  toStatus: { type: String, required: true },
  actorId: { type: Schema.Types.ObjectId, ref: 'User' },
  actorRole: { type: String },
  note: { type: String, maxlength: 300 },
}, { timestamps: { createdAt: true, updatedAt: false } });
schema.index({ bookingId: 1, createdAt: 1 });

// APPEND-ONLY: any update or delete through Mongoose is rejected.
const blocked = ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete', 'deleteOne', 'deleteMany'];
schema.pre(blocked, function () { throw new Error('Booking history is append-only'); });
schema.pre('save', function () { if (!this.isNew) throw new Error('Booking history is append-only'); });
schema.pre('deleteOne', { document: true, query: false }, function () { throw new Error('Booking history is append-only'); });

export default mongoose.model('BookingStatusHistory', schema);
