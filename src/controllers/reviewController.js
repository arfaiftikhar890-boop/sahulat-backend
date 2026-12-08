import Booking from '../models/Booking.js';
import Review from '../models/Review.js';
import ProviderProfile from '../models/ProviderProfile.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok, getPaging, pageMeta } from '../utils/helpers.js';
import { recomputeRating } from '../services/providerService.js';
import { notify } from '../services/notificationService.js';

export const createReview = asyncHandler(async (req, res) => {
  // Eligible only if: your own booking, COMPLETED, has a provider, not already reviewed.
  const booking = await Booking.findOne({ _id: req.body.bookingId, customerId: req.user._id });
  if (!booking) throw new ApiError(404, 'Booking not found');
  if (booking.status !== 'COMPLETED' || !booking.providerId) throw new ApiError(400, 'You can review a booking only after it is completed');
  let review;
  try { review = await Review.create({ bookingId: booking._id, customerId: req.user._id, providerId: booking.providerId, rating: req.body.rating, comment: req.body.comment || '' }); }
  catch (e) { if (e.code === 11000) throw new ApiError(409, 'You have already reviewed this booking'); throw e; }
  await recomputeRating(booking.providerId);
  await notify([booking.providerId], { title: 'New review', titleUr: 'نیا جائزہ', message: `You received ${review.rating} stars for ${booking.trackingNumber}.`, messageUr: `${booking.trackingNumber} کے لیے آپ کو ${review.rating} ستارے ملے۔`, type: 'BOOKING', bookingId: booking._id });
  ok(res, review, undefined, 201);
});

// :providerId is the provider's PROFILE id (public). Customers appear by first name only.
export const providerReviews = asyncHandler(async (req, res) => {
  const profile = await ProviderProfile.findOne({ _id: req.params.providerId, status: 'VERIFIED' });
  if (!profile) throw new ApiError(404, 'Provider not found');
  const { page, limit, skip } = getPaging(req, 5);
  const [rows, total] = await Promise.all([
    Review.find({ providerId: profile.userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('customerId', 'name').lean(),
    Review.countDocuments({ providerId: profile.userId }),
  ]);
  ok(res, rows.map((r) => ({ id: r._id, rating: r.rating, comment: r.comment, createdAt: r.createdAt, customerName: String(r.customerId?.name || 'Customer').split(' ')[0] })), pageMeta(page, limit, total));
});
