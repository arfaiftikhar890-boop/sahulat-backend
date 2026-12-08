import ProviderProfile from '../models/ProviderProfile.js';
import ServiceCategory from '../models/ServiceCategory.js';
import User from '../models/User.js';
import Booking from '../models/Booking.js';
import Payment from '../models/Payment.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok, str, escapeRegex, getPaging, pageMeta } from '../utils/helpers.js';
import { cloudinaryReady, uploadBuffer } from '../config/cloudinary.js';
import { notifyAdmins } from '../services/notificationService.js';
import { shapeBooking } from './bookingController.js';

const CAT_FIELDS = 'nameEn nameUr key icon basePrice';

// Only safe, public fields. No documents, phone, email or CNIC data.
export const publicProvider = (p) => ({
  id: p._id, userId: p.userId?._id || p.userId, name: p.userId?.name, city: p.city, area: p.area, experienceYears: p.experienceYears,
  bio: p.bio, rate: p.rate, categories: p.categoryIds, ratingAvg: p.ratingAvg, ratingCount: p.ratingCount, verified: p.status === 'VERIFIED',
  avatarUrl: p.documents?.find((d) => d.kind === 'PROFILE_IMAGE')?.url || null,
});

// Shared search used by /providers and /services/:id. Only VERIFIED, unsuspended providers appear.
export async function providerQuery({ category, city, area, q, sort, limit = 12, skip = 0, countOnly = false }) {
  const filter = { status: 'VERIFIED', isSuspended: false };
  if (category) filter.categoryIds = category;
  if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, 'i');
  if (area) filter.area = new RegExp(escapeRegex(area), 'i');
  if (q) { const users = await User.find({ role: 'PROVIDER', isActive: true, name: new RegExp(escapeRegex(q), 'i') }).select('_id').limit(100); filter.userId = { $in: users.map((u) => u._id) }; }
  if (countOnly) return ProviderProfile.countDocuments(filter);
  const profiles = await ProviderProfile.find(filter).sort(sort === 'rating' ? { ratingAvg: -1, ratingCount: -1 } : { ratingAvg: -1, createdAt: -1 })
    .skip(skip).limit(limit).populate('userId', 'name isActive').populate('categoryIds', CAT_FIELDS);
  return profiles.filter((p) => p.userId?.isActive);
}

export const listProviders = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 9);
  const params = { category: str(req.query.category), city: str(req.query.city), area: str(req.query.area), q: str(req.query.q), sort: str(req.query.sort) };
  if (params.category && !/^[a-f\d]{24}$/i.test(params.category)) throw new ApiError(400, 'Invalid category');
  const [list, total] = await Promise.all([providerQuery({ ...params, limit, skip }), providerQuery({ ...params, countOnly: true })]);
  ok(res, list.map(publicProvider), pageMeta(page, limit, total));
});

export const publicProfile = asyncHandler(async (req, res) => {
  const p = await ProviderProfile.findOne({ _id: req.params.id, status: 'VERIFIED', isSuspended: false }).populate('userId', 'name isActive').populate('categoryIds', CAT_FIELDS);
  if (!p || !p.userId?.isActive) throw new ApiError(404, 'Provider not found');
  ok(res, publicProvider(p));
});

// ---- Application (multipart: CNIC + certificates + profile image -> Cloudinary) ----
export const apply = asyncHandler(async (req, res) => {
  if (!cloudinaryReady()) throw new ApiError(503, 'File storage is not configured on the server (Cloudinary keys missing)');
  const existing = await ProviderProfile.findOne({ userId: req.user._id });
  if (existing && existing.status !== 'REJECTED') throw new ApiError(409, 'You have already applied. Your application is ' + existing.status.toLowerCase() + '.');
  const files = req.files || {};
  if (!files.cnic?.[0]) throw new ApiError(422, 'CNIC document is required', [{ field: 'cnic', message: 'CNIC document is required' }]);
  const category = await ServiceCategory.findOne({ _id: req.body.categoryId, isActive: true });
  if (!category) throw new ApiError(400, 'Choose a valid service category');

  const folder = `sahulat/providers/${req.user._id}`;
  const up = async (f, kind, authenticated) => ({ kind, ...(await uploadBuffer(f.buffer, { folder, authenticated })), originalName: f.originalname.slice(0, 120), mimeType: f.mimetype, size: f.size });
  const docs = await Promise.all([
    up(files.cnic[0], 'CNIC', true),
    ...(files.certificates || []).map((f) => up(f, 'CERTIFICATE', true)),
    ...(files.profileImage?.[0] ? [up(files.profileImage[0], 'PROFILE_IMAGE', false)] : []), // public: shown on the provider's card
  ]);

  const data = { userId: req.user._id, categoryIds: [category._id], city: req.body.city, area: req.body.area, experienceYears: req.body.experienceYears || 0, bio: req.body.bio || '', documents: docs, status: 'PENDING', rejectionReason: undefined };
  const profile = existing ? Object.assign(existing, data) : new ProviderProfile(data);
  await profile.save();
  await notifyAdmins({ title: 'New provider application', titleUr: 'فراہم کنندہ کی نئی درخواست', message: `${req.user.name} applied as ${category.nameEn} in ${req.body.city}.`, messageUr: `${req.user.name} نے ${category.nameUr} کے طور پر ${req.body.city} میں درخواست دی۔`, type: 'PROVIDER' });
  ok(res, profile, undefined, 201);
});

export const getMyProfile = asyncHandler(async (req, res) => {
  const p = await ProviderProfile.findOne({ userId: req.user._id }).populate('categoryIds', CAT_FIELDS);
  if (!p) throw new ApiError(404, 'No provider profile yet. Please apply first.');
  const obj = p.toJSON(); obj.documents = obj.documents.map(({ publicId, ...d }) => d); // internal ids stay server-side
  ok(res, obj);
});

// Providers can edit descriptive fields only. status / verification / ratings are never accepted from the client.
export const updateMyProfile = asyncHandler(async (req, res) => {
  const p = req.providerProfile;
  if (!p) throw new ApiError(404, 'No provider profile yet');
  for (const k of ['city', 'area', 'bio', 'experienceYears', 'rate']) if (req.body[k] !== undefined) p[k] = req.body[k] === '' ? undefined : req.body[k];
  if (req.body.categoryIds) {
    const valid = await ServiceCategory.countDocuments({ _id: { $in: req.body.categoryIds }, isActive: true });
    if (valid !== new Set(req.body.categoryIds).size) throw new ApiError(400, 'One or more categories are invalid');
    p.categoryIds = req.body.categoryIds;
  }
  if (req.body.availability) p.availability = req.body.availability.filter((a) => a.start < a.end);
  await p.save();
  ok(res, await ProviderProfile.findById(p._id).populate('categoryIds', CAT_FIELDS));
});

// ---- Jobs ----
export const myJobs = asyncHandler(async (req, res) => {
  const me = req.user._id; const p = req.providerProfile;
  const { page, limit, skip } = getPaging(req, 10);
  const scope = str(req.query.scope) || 'all';
  const ACTIVE = ['ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS'];
  let filter = { providerId: me };
  if (scope === 'requests') {
    const open = p && p.status === 'VERIFIED' && !p.isSuspended
      ? [{ providerId: null, status: 'REQUESTED', categoryId: { $in: p.categoryIds }, city: new RegExp(`^${escapeRegex(p.city)}$`, 'i'), declinedBy: { $ne: me } }] : [];
    filter = { $or: [{ providerId: me, status: 'REQUESTED' }, ...open] };
  } else if (scope === 'active') filter.status = { $in: ACTIVE };
  else if (scope === 'history') filter.status = { $in: ['COMPLETED', 'CANCELLED'] };
  const [rows, total] = await Promise.all([
    Booking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('categoryId', 'nameEn nameUr key icon').populate('customerId', 'name').lean(),
    Booking.countDocuments(filter),
  ]);
  ok(res, rows.map((b) => shapeBooking(b, { maskOpen: true })), pageMeta(page, limit, total));
});

export const dashboard = asyncHandler(async (req, res) => {
  const me = req.user._id;
  const [byStatus, earn, recent] = await Promise.all([
    Booking.aggregate([{ $match: { providerId: me } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Payment.aggregate([{ $match: { providerId: me, status: 'SUCCESSFUL' } }, { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }]),
    Booking.find({ providerId: me }).sort({ updatedAt: -1 }).limit(8).populate('categoryId', 'nameEn nameUr').lean(),
  ]);
  const n = Object.fromEntries(byStatus.map((s) => [s._id, s.n]));
  let pending = 0;
  const p = req.providerProfile;
  if (p?.status === 'VERIFIED' && !p.isSuspended) {
    pending = await Booking.countDocuments({ status: 'REQUESTED', $or: [{ providerId: me }, { providerId: null, categoryId: { $in: p.categoryIds }, city: new RegExp(`^${escapeRegex(p.city)}$`, 'i'), declinedBy: { $ne: me } }] });
  }
  ok(res, {
    totalJobs: Object.values(n).reduce((a, b) => a + b, 0), pendingRequests: pending, accepted: n.ACCEPTED || 0,
    active: (n.ACCEPTED || 0) + (n.ON_THE_WAY || 0) + (n.IN_PROGRESS || 0), completed: n.COMPLETED || 0,
    earnings: earn[0]?.total || 0, ratingAvg: p?.ratingAvg || 0, ratingCount: p?.ratingCount || 0,
    profileStatus: p?.status || null, recent: recent.map((b) => shapeBooking(b)),
  });
});

export const earnings = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 10);
  const filter = { providerId: req.user._id, status: { $in: ['SUCCESSFUL', 'REFUNDED'] } };
  const [rows, total, sum, daily] = await Promise.all([
    Payment.find(filter).sort({ paidAt: -1 }).skip(skip).limit(limit).populate({ path: 'bookingId', select: 'trackingNumber categoryId', populate: { path: 'categoryId', select: 'nameEn nameUr' } }).lean(),
    Payment.countDocuments(filter),
    Payment.aggregate([{ $match: { providerId: req.user._id, status: 'SUCCESSFUL' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    Payment.aggregate([{ $match: { providerId: req.user._id, status: 'SUCCESSFUL', paidAt: { $gte: new Date(Date.now() - 30 * 864e5) } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt' } }, amount: { $sum: '$amount' } } }, { $sort: { _id: 1 } }]),
  ]);
  ok(res, { total: sum[0]?.total || 0, daily: daily.map((d) => ({ date: d._id, amount: d.amount })), payments: rows.map((r) => ({ id: r._id, amount: r.amount, status: r.status, paidAt: r.paidAt, receiptNumber: r.receiptNumber, trackingNumber: r.bookingId?.trackingNumber, category: r.bookingId?.categoryId })) }, pageMeta(page, limit, total));
});
