import mongoose from 'mongoose';
import User from '../models/User.js';
import ProviderProfile from '../models/ProviderProfile.js';
import Booking from '../models/Booking.js';
import BookingStatusHistory from '../models/BookingStatusHistory.js';
import Payment from '../models/Payment.js';
import AdminAuditLog from '../models/AdminAuditLog.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok, str, escapeRegex, getPaging, pageMeta, toCsv } from '../utils/helpers.js';
import { audit } from '../utils/audit.js';
import { signedDocUrl } from '../config/cloudinary.js';
import { notify } from '../services/notificationService.js';
import { creditWallet } from '../services/paymentService.js';
import { STATUSES } from '../models/Booking.js';

const ACTIVE = ['REQUESTED', 'ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS'];
const ci = (s) => new RegExp(`^${escapeRegex(s)}$`, 'i');

export const dashboard = asyncHandler(async (_req, res) => {
  const [customers, providers, verified, pending, total, active, completed, cancelled, rev, recent] = await Promise.all([
    User.countDocuments({ role: 'CUSTOMER' }), User.countDocuments({ role: 'PROVIDER' }),
    ProviderProfile.countDocuments({ status: 'VERIFIED' }), ProviderProfile.countDocuments({ status: 'PENDING' }),
    Booking.countDocuments(), Booking.countDocuments({ status: { $in: ACTIVE } }), Booking.countDocuments({ status: 'COMPLETED' }), Booking.countDocuments({ status: 'CANCELLED' }),
    Payment.aggregate([{ $match: { status: 'SUCCESSFUL' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    Booking.find().sort({ createdAt: -1 }).limit(6).populate('categoryId', 'nameEn nameUr').lean(),
  ]);
  ok(res, { customers, providers, verifiedProviders: verified, pendingApplications: pending, totalBookings: total, activeBookings: active, completedBookings: completed, cancelledBookings: cancelled, revenue: rev[0]?.total || 0,
    recentBookings: recent.map((b) => ({ _id: b._id, trackingNumber: b.trackingNumber, status: b.status, city: b.city, price: b.price, category: b.categoryId, createdAt: b.createdAt })) });
});

function bookingFilter(q) {
  const f = {};
  if (str(q.tracking)) f.trackingNumber = new RegExp(escapeRegex(str(q.tracking)), 'i');
  if (str(q.status) && STATUSES.includes(str(q.status))) f.status = str(q.status);
  if (str(q.category) && mongoose.isValidObjectId(str(q.category))) f.categoryId = new mongoose.Types.ObjectId(str(q.category));
  if (str(q.city)) f.city = ci(str(q.city));
  if (str(q.area)) f.area = new RegExp(escapeRegex(str(q.area)), 'i');
  return f;
}

export const bookings = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 10);
  const filter = bookingFilter(req.query);
  const [rows, total] = await Promise.all([
    Booking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('categoryId', 'nameEn nameUr').populate('customerId', 'name').populate('providerId', 'name').lean(),
    Booking.countDocuments(filter),
  ]);
  ok(res, rows.map((b) => ({ ...b, category: b.categoryId, customer: b.customerId, provider: b.providerId })), pageMeta(page, limit, total));
});

export const analytics = asyncHandler(async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 7), 365);
  const since = new Date(Date.now() - days * 864e5);
  const [byStatus, byCategory, byLocation, revenue, perf, revByProvider] = await Promise.all([
    Booking.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Booking.aggregate([{ $group: { _id: '$categoryId', count: { $sum: 1 } } }, { $lookup: { from: 'servicecategories', localField: '_id', foreignField: '_id', as: 'c' } }, { $unwind: '$c' }, { $project: { nameEn: '$c.nameEn', nameUr: '$c.nameUr', count: 1 } }, { $sort: { count: -1 } }]),
    Booking.aggregate([{ $group: { _id: { city: '$city', area: '$area' }, count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }, { $project: { _id: 0, city: '$_id.city', area: '$_id.area', count: 1 } }]),
    Payment.aggregate([{ $match: { status: 'SUCCESSFUL', paidAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt' } }, revenue: { $sum: '$amount' }, payments: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Booking.aggregate([{ $match: { providerId: { $ne: null } } }, { $group: { _id: '$providerId', jobs: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } } } },
      { $sort: { completed: -1, jobs: -1 } }, { $limit: 10 }, { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } }, { $unwind: '$u' },
      { $lookup: { from: 'providerprofiles', localField: '_id', foreignField: 'userId', as: 'p' } }, { $unwind: { path: '$p', preserveNullAndEmptyArrays: true } },
      { $project: { name: '$u.name', jobs: 1, completed: 1, rating: { $ifNull: ['$p.ratingAvg', 0] } } }]),
    Payment.aggregate([{ $match: { status: 'SUCCESSFUL' } }, { $group: { _id: '$providerId', revenue: { $sum: '$amount' } } }]),
  ]);
  const revMap = new Map(revByProvider.map((r) => [String(r._id), r.revenue]));
  ok(res, {
    byStatus: byStatus.map((s) => ({ status: s._id, count: s.count })), byCategory, byLocation,
    revenueOverTime: revenue.map((r) => ({ date: r._id, revenue: r.revenue, payments: r.payments })),
    providerPerformance: perf.map((p) => ({ providerId: p._id, name: p.name, jobs: p.jobs, completed: p.completed, rating: p.rating, revenue: revMap.get(String(p._id)) || 0 })),
  });
});

export const users = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 10);
  const filter = {};
  if (['CUSTOMER', 'PROVIDER', 'ADMIN'].includes(str(req.query.role))) filter.role = str(req.query.role);
  if (str(req.query.status) === 'suspended') filter.isActive = false;
  if (str(req.query.q)) { const re = new RegExp(escapeRegex(str(req.query.q)), 'i'); filter.$or = [{ name: re }, { email: re }, { phone: re }]; }
  const [rows, total] = await Promise.all([User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit), User.countDocuments(filter)]);
  ok(res, rows, pageMeta(page, limit, total));
});

export const setUserStatus = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');
  if (user.role === 'ADMIN') throw new ApiError(403, 'Admin accounts cannot be suspended here');
  user.isActive = !req.body.suspend; user.suspendedReason = req.body.suspend ? req.body.reason : undefined;
  await user.save();
  if (user.role === 'PROVIDER') await ProviderProfile.updateOne({ userId: user._id }, { isSuspended: !!req.body.suspend });
  await audit(req, req.body.suspend ? 'USER_SUSPENDED' : 'USER_REACTIVATED', 'User', user._id, { reason: req.body.reason });
  ok(res, user);
});

// ---- Providers ----
export const providers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 10);
  const filter = {};
  if (['PENDING', 'VERIFIED', 'REJECTED'].includes(str(req.query.status))) filter.status = str(req.query.status);
  if (str(req.query.q)) { const us = await User.find({ role: 'PROVIDER', $or: [{ name: new RegExp(escapeRegex(str(req.query.q)), 'i') }, { email: new RegExp(escapeRegex(str(req.query.q)), 'i') }] }).select('_id'); filter.userId = { $in: us.map((u) => u._id) }; }
  const [rows, total] = await Promise.all([
    ProviderProfile.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('userId', 'name email phone isActive').populate('categoryIds', 'nameEn nameUr'), ProviderProfile.countDocuments(filter)]);
  ok(res, rows.map((p) => ({ id: p._id, user: p.userId, categories: p.categoryIds, city: p.city, area: p.area, experienceYears: p.experienceYears, status: p.status, isSuspended: p.isSuspended, ratingAvg: p.ratingAvg, createdAt: p.createdAt })), pageMeta(page, limit, total));
});

export const pendingProviders = asyncHandler(async (req, res) => { req.query.status = 'PENDING'; return providers(req, res); });

export const providerDetail = asyncHandler(async (req, res) => {
  const p = await ProviderProfile.findById(req.params.id).populate('userId', 'name email phone isActive createdAt').populate('categoryIds', 'nameEn nameUr');
  if (!p) throw new ApiError(404, 'Provider application not found');
  const obj = p.toJSON();
  obj.documents = p.documents.map((d) => ({ _id: d._id, kind: d.kind, originalName: d.originalName, mimeType: d.mimeType, size: d.size, uploadedAt: d.uploadedAt, viewUrl: signedDocUrl(d) }));
  await audit(req, 'PROVIDER_DOCS_VIEWED', 'ProviderProfile', p._id);
  ok(res, obj);
});

export const verifyProvider = asyncHandler(async (req, res) => {
  const p = await ProviderProfile.findById(req.params.id);
  if (!p) throw new ApiError(404, 'Provider application not found');
  p.status = 'VERIFIED'; p.verifiedAt = new Date(); p.verifiedBy = req.user._id; p.rejectionReason = undefined;
  await p.save();
  await audit(req, 'PROVIDER_VERIFIED', 'ProviderProfile', p._id);
  await notify([p.userId], { title: 'You are verified!', titleUr: 'آپ کی تصدیق ہو گئی!', message: 'Your provider profile is verified. You can now receive bookings.', messageUr: 'آپ کا پروفائل تصدیق شدہ ہے۔ اب آپ بکنگز حاصل کر سکتے ہیں۔', type: 'PROVIDER' });
  ok(res, { id: p._id, status: p.status });
});

export const rejectProvider = asyncHandler(async (req, res) => {
  const p = await ProviderProfile.findById(req.params.id);
  if (!p) throw new ApiError(404, 'Provider application not found');
  p.status = 'REJECTED'; p.rejectionReason = req.body.reason; p.verifiedAt = undefined; p.verifiedBy = undefined;
  await p.save();
  await audit(req, 'PROVIDER_REJECTED', 'ProviderProfile', p._id, { reason: req.body.reason });
  await notify([p.userId], { title: 'Application rejected', titleUr: 'درخواست مسترد', message: `Reason: ${req.body.reason}`, messageUr: `وجہ: ${req.body.reason}`, type: 'PROVIDER' });
  ok(res, { id: p._id, status: p.status });
});

export const suspendProvider = asyncHandler(async (req, res) => {
  const p = await ProviderProfile.findById(req.params.id);
  if (!p) throw new ApiError(404, 'Provider application not found');
  p.isSuspended = !!req.body.suspend; await p.save();
  await audit(req, p.isSuspended ? 'PROVIDER_SUSPENDED' : 'PROVIDER_UNSUSPENDED', 'ProviderProfile', p._id, { reason: req.body.reason });
  ok(res, { id: p._id, isSuspended: p.isSuspended });
});

// Demo helper: admin can add simulated money to a customer wallet (ledger + audit log).
export const topupWallet = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, role: 'CUSTOMER' });
  if (!user) throw new ApiError(404, 'Customer not found');
  const session = await mongoose.startSession(); let wallet;
  try { await session.withTransaction(async () => { ({ wallet } = await creditWallet({ userId: user._id, amount: req.body.amount, reason: 'ADMIN_TOPUP', reference: `TOPUP-${new mongoose.Types.ObjectId()}`, session })); }); } finally { session.endSession(); }
  await audit(req, 'WALLET_TOPUP', 'User', user._id, { amount: req.body.amount });
  ok(res, { balance: wallet.balance });
});

export const auditLogs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 20);
  const [rows, total] = await Promise.all([AdminAuditLog.find().sort({ createdAt: -1 }).skip(skip).limit(limit).populate('adminId', 'name').lean(), AdminAuditLog.countDocuments()]);
  ok(res, rows, pageMeta(page, limit, total));
});

// CSV exports (capped at 5000 rows). Cells are sanitised against formula injection.
export const reports = asyncHandler(async (req, res) => {
  const type = req.params.type; let csv; const cap = 5000;
  if (type === 'bookings') {
    const rows = await Booking.find(bookingFilter(req.query)).sort({ createdAt: -1 }).limit(cap).populate('categoryId', 'nameEn').populate('customerId', 'name').populate('providerId', 'name').lean();
    csv = toCsv(rows, [
      { label: 'Tracking', value: (b) => b.trackingNumber }, { label: 'Created', value: (b) => b.createdAt }, { label: 'Service', value: (b) => b.categoryId?.nameEn },
      { label: 'Customer', value: (b) => b.customerId?.name }, { label: 'Provider', value: (b) => b.providerId?.name }, { label: 'City', value: (b) => b.city }, { label: 'Area', value: (b) => b.area },
      { label: 'Status', value: (b) => b.status }, { label: 'Payment', value: (b) => b.paymentStatus }, { label: 'Price PKR', value: (b) => b.price }]);
  } else if (type === 'revenue') {
    const rows = await Payment.find({ status: { $in: ['SUCCESSFUL', 'REFUNDED'] } }).sort({ paidAt: -1 }).limit(cap).populate('customerId', 'name').populate('providerId', 'name').populate('bookingId', 'trackingNumber').lean();
    csv = toCsv(rows, [
      { label: 'Receipt', value: (p) => p.receiptNumber }, { label: 'Paid at', value: (p) => p.paidAt }, { label: 'Tracking', value: (p) => p.bookingId?.trackingNumber },
      { label: 'Customer', value: (p) => p.customerId?.name }, { label: 'Provider', value: (p) => p.providerId?.name }, { label: 'Amount PKR', value: (p) => p.amount }, { label: 'Status', value: (p) => p.status }, { label: 'Reference', value: (p) => p.transactionRef }]);
  } else if (type === 'providers') {
    const rows = await ProviderProfile.find().limit(cap).populate('userId', 'name email').lean();
    const stats = await Booking.aggregate([{ $match: { providerId: { $ne: null } } }, { $group: { _id: '$providerId', jobs: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } } } }]);
    const rev = await Payment.aggregate([{ $match: { status: 'SUCCESSFUL' } }, { $group: { _id: '$providerId', revenue: { $sum: '$amount' } } }]);
    const sm = new Map(stats.map((s) => [String(s._id), s])); const rm = new Map(rev.map((r) => [String(r._id), r.revenue]));
    csv = toCsv(rows, [
      { label: 'Provider', value: (p) => p.userId?.name }, { label: 'Email', value: (p) => p.userId?.email }, { label: 'City', value: (p) => p.city }, { label: 'Status', value: (p) => p.status },
      { label: 'Jobs', value: (p) => sm.get(String(p.userId?._id))?.jobs || 0 }, { label: 'Completed', value: (p) => sm.get(String(p.userId?._id))?.completed || 0 },
      { label: 'Rating', value: (p) => p.ratingAvg }, { label: 'Reviews', value: (p) => p.ratingCount }, { label: 'Revenue PKR', value: (p) => rm.get(String(p.userId?._id)) || 0 }]);
  } else throw new ApiError(404, 'Unknown report type');
  await audit(req, 'REPORT_EXPORTED', 'Report', type);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="sahulat-${type}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('\uFEFF' + csv);
});
