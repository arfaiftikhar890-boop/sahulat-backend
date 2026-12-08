import mongoose from 'mongoose';
const { Schema } = mongoose;

const documentSchema = new Schema({
  kind: { type: String, enum: ['CNIC', 'CERTIFICATE', 'PROFILE_IMAGE'], required: true },
  url: { type: String, required: true },          // Cloudinary URL (never a local path)
  publicId: { type: String, required: true },
  resourceType: String, format: String,
  deliveryType: { type: String, enum: ['upload', 'authenticated'], default: 'authenticated' },
  originalName: String, mimeType: String, size: Number,
  uploadedAt: { type: Date, default: Date.now },
}, { _id: true });

const availabilitySchema = new Schema({
  day: { type: Number, min: 0, max: 6, required: true }, // 0 = Sunday
  start: { type: String, match: /^\d{2}:\d{2}$/, required: true },
  end: { type: String, match: /^\d{2}:\d{2}$/, required: true },
}, { _id: false });

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  categoryIds: [{ type: Schema.Types.ObjectId, ref: 'ServiceCategory' }],
  city: { type: String, required: true, trim: true },
  area: { type: String, required: true, trim: true },
  experienceYears: { type: Number, min: 0, max: 60, default: 0 },
  bio: { type: String, maxlength: 600, default: '' },
  rate: { type: Number, min: 0 },                  // optional provider price (PKR); falls back to category basePrice
  documents: [documentSchema],
  availability: [availabilitySchema],              // empty = available any time
  status: { type: String, enum: ['PENDING', 'VERIFIED', 'REJECTED'], default: 'PENDING' },
  rejectionReason: String,
  isSuspended: { type: Boolean, default: false },
  verifiedAt: Date,
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  ratingAvg: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },
}, { timestamps: true });

schema.index({ status: 1, isSuspended: 1, categoryIds: 1, city: 1 });
export default mongoose.model('ProviderProfile', schema);
