import ProviderProfile from '../models/ProviderProfile.js';
import User from '../models/User.js';
import Review from '../models/Review.js';
import { SLOTS } from '../utils/helpers.js';

// A provider can receive work only when VERIFIED, not suspended, and with an active account.
export async function getVerifiedProfile(userId) {
  const p = await ProviderProfile.findOne({ userId });
  if (!p || p.status !== 'VERIFIED' || p.isSuspended) return null;
  if (!(await User.exists({ _id: userId, isActive: true }))) return null;
  return p;
}

const sameCity = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Open (unassigned) requests are visible only to verified providers of that category and city.
export async function canSeeOpenBooking(userId, booking) {
  const p = await getVerifiedProfile(userId);
  if (!p) return false;
  return p.categoryIds.some((id) => id.equals(booking.categoryId)) && sameCity(p.city, booking.city) && !booking.declinedBy.some((id) => id.equals(userId));
}

export const dateKey = (d) => new Date(d).toISOString().slice(0, 10);
export const slotKeyFor = (providerId, date, slot) => `${providerId}|${dateKey(date)}|${slot}`;

// Weekly availability check. Empty availability = open any time.
export function inAvailability(profile, date, slot) {
  if (!profile.availability?.length) return true;
  const [s, e] = slot.split('-');
  const day = new Date(date).getUTCDay();
  return profile.availability.some((a) => a.day === day && a.start <= s && a.end >= e);
}
export const isValidSlot = (slot) => SLOTS.includes(slot);

// Reliable rating: always recomputed from the reviews collection by aggregation.
export async function recomputeRating(providerUserId) {
  const [r] = await Review.aggregate([{ $match: { providerId: providerUserId } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }]);
  await ProviderProfile.updateOne({ userId: providerUserId }, { ratingAvg: r ? Math.round(r.avg * 10) / 10 : 0, ratingCount: r ? r.count : 0 });
}
