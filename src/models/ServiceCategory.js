import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, lowercase: true, trim: true },
  nameEn: { type: String, required: true, trim: true },
  nameUr: { type: String, required: true, trim: true },
  descriptionEn: { type: String, default: '' },
  descriptionUr: { type: String, default: '' },
  icon: { type: String, default: 'Wrench' }, // lucide-react icon name
  basePrice: { type: Number, required: true, min: 0 }, // PKR, authoritative default price
  isActive: { type: Boolean, default: true },
  sortOrder: { type: Number, default: 0 },
}, { timestamps: true });
schema.index({ nameEn: 'text', nameUr: 'text' });
export default mongoose.model('ServiceCategory', schema);
