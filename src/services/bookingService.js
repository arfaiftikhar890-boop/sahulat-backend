import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import BookingStatusHistory from '../models/BookingStatusHistory.js';
import ServiceCategory from '../models/ServiceCategory.js';
import ProviderProfile from '../models/ProviderProfile.js';
import { nextSeq } from '../models/BookingCounter.js';
import { ApiError } from '../utils/ApiError.js';
import { SLOTS, escapeRegex } from '../utils/helpers.js';
import { getVerifiedProfile, inAvailability, slotKeyFor } from './providerService.js';
import { refundBookingPayment } from './paymentService.js';
import { notify, notifyAdmins, emitBooking } from './notificationService.js';

// ---- Business rules: who may move a booking to which status ----
// Cancellation: customers until the provider is on the way, providers only by rejecting a
// fresh request, admins at any time before completion. Paid bookings are refunded automatically.
export const TRANSITIONS = {
  REQUESTED: { ACCEPTED: ['PROVIDER'], CANCELLED: ['CUSTOMER', 'PROVIDER', 'ADMIN'] },
  ACCEPTED: { ON_THE_WAY: ['PROVIDER'], CANCELLED: ['CUSTOMER', 'ADMIN'] },
  ON_THE_WAY: { IN_PROGRESS: ['PROVIDER'], CANCELLED: ['ADMIN'] },
  IN_PROGRESS: { COMPLETED: ['PROVIDER'], CANCELLED: ['ADMIN'] },
  COMPLETED: {},
  CANCELLED: {},
};

// Which next statuses the UI should offer this user for this booking.
export function allowedActions(booking, user) {
  const rules = TRANSITIONS[booking.status] || {};
  return Object.entries(rules).filter(([to, roles]) => {
    if (!roles.includes(user.role)) return false;
    if (user.role === 'PROVIDER' && to === 'CANCELLED') return booking.providerId && booking.providerId.equals(user._id);
    return true;
  }).map(([to]) => to);
}

const MSG = {
  ACCEPTED: ['Booking accepted', 'بکنگ قبول ہو گئی', (b, p) => `${p} accepted your booking ${b.trackingNumber}.`, (b, p) => `${p} نے آپ کی بکنگ ${b.trackingNumber} قبول کر لی۔`],
  ON_THE_WAY: ['Provider is on the way', 'فراہم کنندہ راستے میں ہے', (b, p) => `${p} is on the way for ${b.trackingNumber}.`, (b, p) => `${p} ${b.trackingNumber} کے لیے روانہ ہو گیا ہے۔`],
  IN_PROGRESS: ['Work in progress', 'کام جاری ہے', (b) => `Work has started on ${b.trackingNumber}.`, (b) => `${b.trackingNumber} پر کام شروع ہو گیا ہے۔`],
  COMPLETED: ['Job completed', 'کام مکمل ہو گیا', (b) => `${b.trackingNumber} is complete. Please pay and leave a review.`, (b) => `${b.trackingNumber} مکمل ہو گیا۔ براہ کرم ادائیگی کریں اور جائزہ دیں۔`],
  CANCELLED: ['Booking cancelled', 'بکنگ منسوخ ہو گئی', (b) => `Booking ${b.trackingNumber} was cancelled.`, (b) => `بکنگ ${b.trackingNumber} منسوخ کر دی گئی۔`],
};

function parseDay(s) {
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) throw new ApiError(400, 'Invalid date');
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  if (d < today) throw new ApiError(400, 'Preferred date cannot be in the past');
  return d;
}

export async function createBooking(customer, body) {
  const category = await ServiceCategory.findOne({ _id: body.categoryId, isActive: true });
  if (!category) throw new ApiError(404, 'Service category not found');
  if (!SLOTS.includes(body.timeSlot)) throw new ApiError(400, 'Invalid time slot');
  const preferredDate = parseDay(body.preferredDate);

  let providerId = null; let price = category.basePrice; // price is decided HERE, never by the client
  if (body.providerId) {
    const profile = await getVerifiedProfile(body.providerId);
    if (!profile) throw new ApiError(400, 'This provider is not available for bookings');
    if (!profile.categoryIds.some((id) => id.equals(category._id))) throw new ApiError(400, 'This provider does not offer that service');
    if (!inAvailability(profile, preferredDate, body.timeSlot)) throw new ApiError(400, 'The provider is not available at that day/time');
    providerId = profile.userId;
    price = profile.rate ?? category.basePrice;
  }

  const year = new Date().getFullYear();
  const trackingNumber = `SH-${year}-${String(await nextSeq(`booking-${year}`)).padStart(4, '0')}`;
  const session = await mongoose.startSession();
  let booking;
  try {
    await session.withTransaction(async () => {
      [booking] = await Booking.create([{
        trackingNumber, customerId: customer._id, providerId, categoryId: category._id,
        description: body.description, address: body.address, city: body.city, area: body.area,
        preferredDate, timeSlot: body.timeSlot, notes: body.notes || '', price,
        ...(providerId ? { slotKey: slotKeyFor(providerId, preferredDate, body.timeSlot) } : {}),
      }], { session });
      await BookingStatusHistory.create([{ bookingId: booking._id, fromStatus: null, toStatus: 'REQUESTED', actorId: customer._id, actorRole: 'CUSTOMER', note: 'Booking created' }], { session });
    });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'That provider is already booked for this time slot. Please choose another slot.');
    throw e;
  } finally { session.endSession(); }

  // Notifications (persisted + real time) once the data is safely committed.
  let providerIds = providerId ? [providerId] : [];
  if (!providerId) {
    const eligible = await ProviderProfile.find({ status: 'VERIFIED', isSuspended: false, categoryIds: category._id, city: new RegExp(`^${escapeRegex(body.city)}$`, 'i') }).select('userId').limit(50).lean();
    providerIds = eligible.map((p) => p.userId);
  }
  await notify(providerIds, { title: 'New job request', titleUr: 'نئی کام کی درخواست', message: `${category.nameEn} in ${body.area}, ${body.city} (${trackingNumber}).`, messageUr: `${category.nameUr} — ${body.area}، ${body.city} (${trackingNumber})۔`, type: 'BOOKING', bookingId: booking._id });
  await notifyAdmins({ title: 'New booking', titleUr: 'نئی بکنگ', message: `${trackingNumber} — ${category.nameEn}, ${body.city}.`, messageUr: `${trackingNumber} — ${category.nameUr}، ${body.city}۔`, type: 'BOOKING', bookingId: booking._id });
  emitBooking(booking, providerIds);
  return booking;
}

// Single entry point for every status change. Validates transition + role, then (in ONE transaction)
// updates the booking, appends history and refunds if cancelling a paid booking.
export async function transitionBooking({ booking, actor, toStatus, note }) {
  const rule = TRANSITIONS[booking.status]?.[toStatus];
  if (!rule) throw new ApiError(400, `A booking that is ${booking.status} cannot become ${toStatus}`);
  if (!rule.includes(actor.role)) throw new ApiError(403, 'Your role cannot make this change');
  if (actor.role === 'PROVIDER' && toStatus !== 'ACCEPTED' && !(booking.providerId && booking.providerId.equals(actor._id))) throw new ApiError(403, 'This job is not assigned to you');
  if (actor.role === 'CUSTOMER' && !booking.customerId.equals(actor._id)) throw new ApiError(403, 'Not your booking');

  const from = booking.status; const now = new Date();
  const filter = { _id: booking._id, status: from }; // optimistic lock: fails if someone else changed it first
  const set = { status: toStatus }; const unset = {};
  let profile = null;

  if (toStatus === 'ACCEPTED') {
    profile = await getVerifiedProfile(actor._id);
    if (!profile) throw new ApiError(403, 'Only verified providers can accept jobs');
    if (!booking.providerId) {
      const eligible = profile.categoryIds.some((id) => id.equals(booking.categoryId)) && profile.city.toLowerCase() === booking.city.toLowerCase();
      if (!eligible) throw new ApiError(403, 'This job does not match your service area or category');
    }
    if (!inAvailability(profile, booking.preferredDate, booking.timeSlot)) throw new ApiError(400, 'This slot is outside your availability');
    filter.$or = [{ providerId: null }, { providerId: actor._id }];
    set.providerId = actor._id; set.acceptedAt = now;
    set.slotKey = slotKeyFor(actor._id, booking.preferredDate, booking.timeSlot);
    if (!booking.providerId && profile.rate != null) set.price = profile.rate;
  }
  if (toStatus === 'COMPLETED') { set.completedAt = now; unset.slotKey = 1; }
  if (toStatus === 'CANCELLED') { Object.assign(set, { cancelledAt: now, cancelledBy: actor._id }); if (note) set.cancelReason = note; unset.slotKey = 1; }

  const session = await mongoose.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const update = { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) };
      updated = await Booking.findOneAndUpdate(filter, update, { new: true, session });
      if (!updated) throw new ApiError(409, 'This booking was just changed by someone else. Please refresh.');
      await BookingStatusHistory.create([{ bookingId: booking._id, fromStatus: from, toStatus, actorId: actor._id, actorRole: actor.role, note }], { session });
      if (toStatus === 'CANCELLED') await refundBookingPayment(updated, session);
    });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'You already have a job in that time slot');
    throw e;
  } finally { session.endSession(); }

  updated = await Booking.findById(updated._id);
  await announce(updated, actor, toStatus, profile);
  return updated;
}

async function announce(b, actor, toStatus, profile) {
  const [tEn, tUr, mEn, mUr] = MSG[toStatus];
  const pname = actor.role === 'PROVIDER' ? actor.name : 'Your provider';
  const base = { type: 'BOOKING', bookingId: b._id };
  const tpl = (extra = '') => ({ title: tEn, titleUr: tUr, message: mEn(b, pname) + extra, messageUr: mUr(b, pname), ...base });
  if (toStatus === 'CANCELLED') {
    const others = [b.customerId, b.providerId].filter((id) => id && !id.equals(actor._id));
    await notify(others, tpl(actor.role === 'ADMIN' ? ' (by admin)' : ''));
    if (b.paymentStatus === 'REFUNDED') await notify([b.customerId], { title: 'Refund issued', titleUr: 'رقم واپس کر دی گئی', message: `PKR ${b.price} was returned to your Sahulat Wallet.`, messageUr: `PKR ${b.price} آپ کے سہولت والٹ میں واپس کر دیے گئے۔`, type: 'PAYMENT', bookingId: b._id });
  } else {
    await notify([b.customerId], tpl());
  }
  emitBooking(b);
}

// A provider declining: if the job was addressed to them it is cancelled; if it is an open
// request it is simply hidden from them.
export async function declineBooking(booking, actor) {
  if (booking.status !== 'REQUESTED') throw new ApiError(400, 'Only new requests can be declined');
  if (booking.providerId && booking.providerId.equals(actor._id)) {
    return transitionBooking({ booking, actor, toStatus: 'CANCELLED', note: 'Declined by provider' });
  }
  if (booking.providerId) throw new ApiError(403, 'This job is assigned to another provider');
  await Booking.updateOne({ _id: booking._id }, { $addToSet: { declinedBy: actor._id } });
  return booking;
}
