import mongoose from 'mongoose';
const { Schema } = mongoose;

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^\S+@\S+\.\S+$/ },
  phone: { type: String, trim: true, maxlength: 20 },
  passwordHash: { type: String, required: true, select: false }, // bcrypt hash; never returned by the API
  role: { type: String, enum: ['CUSTOMER', 'PROVIDER', 'ADMIN'], default: 'CUSTOMER', required: true },
  city: { type: String, trim: true, maxlength: 60 },
  area: { type: String, trim: true, maxlength: 60 },
  address: { type: String, trim: true, maxlength: 300 },
  isActive: { type: Boolean, default: true },
  suspendedReason: String,
  lastLoginAt: Date,
}, { timestamps: true });

userSchema.index({ role: 1, isActive: 1 });
userSchema.set('toJSON', { transform: (_d, r) => { delete r.passwordHash; delete r.__v; return r; } });

export default mongoose.model('User', userSchema);
