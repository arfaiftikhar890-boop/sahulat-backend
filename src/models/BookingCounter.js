import mongoose from 'mongoose';
// One document per sequence (e.g. "booking-2026"). $inc with upsert is atomic, so
// concurrent requests can never receive the same number.
const schema = new mongoose.Schema({ _id: String, seq: { type: Number, default: 0 } });
const BookingCounter = mongoose.model('BookingCounter', schema);
export default BookingCounter;

export async function nextSeq(name) {
  const doc = await BookingCounter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true });
  return doc.seq;
}
