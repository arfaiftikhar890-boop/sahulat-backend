import Booking from '../models/Booking.js';
import BookingStatusHistory from '../models/BookingStatusHistory.js';
import Payment from '../models/Payment.js';
import Review from '../models/Review.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok, str, getPaging, pageMeta } from '../utils/helpers.js';
import { createBooking, transitionBooking, declineBooking, allowedActions } from '../services/bookingService.js';
import { STATUSES } from '../models/Booking.js';

// Renames populated refs to friendly keys. For open requests, a provider only sees the area (no street address / full name / phone).
export function shapeBooking(b, { maskOpen = false } = {}) {
  const o = typeof b.toObject === 'function' ? b.toObject() : { ...b };
  const cat = o.categoryId && o.categoryId._id ? o.categoryId : null;
  const cust = o.customerId && o.customerId._id ? o.customerId : null;
  const prov = o.providerId && o.providerId._id ? o.providerId : null;
  const out = { ...o, ...(cat ? { category: cat, categoryId: cat._id } : {}), ...(cust ? { customer: cust, customerId: cust._id } : {}), ...(prov ? { provider: prov, providerId: prov._id } : {}) };
  if (maskOpen && !out.providerId) {
    out.address = `${out.area}, ${out.city}`;
    if (out.customer) out.customer = { name: String(out.customer.name).split(' ')[0] };
  }
  delete out.declinedBy; delete out.slotKey; delete out.__v;
  return out;
}

export const create = asyncHandler(async (req, res) => {
  const booking = await createBooking(req.user, req.body);
  ok(res, booking, undefined, 201);
});

export const myBookings = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 10);
  const filter = { customerId: req.user._id };
  const status = str(req.query.status);
  if (status) { if (!STATUSES.includes(status)) throw new ApiError(400, 'Invalid status'); filter.status = status; }
  if (str(req.query.active) === 'true') filter.status = { $in: ['REQUESTED', 'ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS'] };
  const [rows, total] = await Promise.all([
    Booking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('categoryId', 'nameEn nameUr key icon').populate('providerId', 'name').lean(),
    Booking.countDocuments(filter),
  ]);
  ok(res, rows.map((b) => shapeBooking(b)), pageMeta(page, limit, total));
});

// Full detail incl. append-only history. req.booking was authorised by checkBookingOwnership.
export const getOne = asyncHandler(async (req, res) => {
  const id = req.booking._id;
  const [b, history, payment, review] = await Promise.all([
    Booking.findById(id).populate('categoryId', 'nameEn nameUr key icon basePrice').populate('customerId', 'name phone').populate('providerId', 'name phone').lean(),
    BookingStatusHistory.find({ bookingId: id }).sort({ createdAt: 1 }).populate('actorId', 'name').lean(),
    Payment.findOne({ bookingId: id, status: { $in: ['SUCCESSFUL', 'REFUNDED'] } }).sort({ createdAt: -1 }).select('receiptNumber amount status paidAt').lean(),
    Review.findOne({ bookingId: id }).select('rating comment').lean(),
  ]);
  const shaped = shapeBooking(b, { maskOpen: req.user.role === 'PROVIDER' });
  ok(res, { ...shaped, history: history.map((h) => ({ ...h, actor: h.actorId, actorId: h.actorId?._id })), payment, review, allowedActions: allowedActions(req.booking, req.user) });
});

export const updateStatus = asyncHandler(async (req, res) => {
  const updated = await transitionBooking({ booking: req.booking, actor: req.user, toStatus: req.body.status, note: req.body.note });
  ok(res, { id: updated._id, status: updated.status, paymentStatus: updated.paymentStatus });
});

export const decline = asyncHandler(async (req, res) => {
  const b = await declineBooking(req.booking, req.user);
  ok(res, { id: b._id, status: b.status });
});

// PUBLIC: deliberately tiny. No address, phone, names, documents or payment info.
export const track = asyncHandler(async (req, res) => {
  const b = await Booking.findOne({ trackingNumber: String(req.params.trackingNumber).toUpperCase() }).populate('categoryId', 'nameEn nameUr').lean();
  if (!b) throw new ApiError(404, 'No booking found with that tracking number');
  ok(res, { trackingNumber: b.trackingNumber, category: { nameEn: b.categoryId.nameEn, nameUr: b.categoryId.nameUr }, status: b.status, createdAt: b.createdAt });
});
