import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  balance: { type: Number, default: 0, min: 0 }, // PKR, whole rupees; can never go negative
}, { timestamps: true });
export default mongoose.model('Wallet', schema);
