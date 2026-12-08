import Payment from '../models/Payment.js';
import WalletTransaction from '../models/WalletTransaction.js';
import User from '../models/User.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok, getPaging, pageMeta } from '../utils/helpers.js';
import { payBooking, getOrCreateWallet } from '../services/paymentService.js';

export const getWallet = asyncHandler(async (req, res) => { const w = await getOrCreateWallet(req.user._id); ok(res, { balance: w.balance, currency: 'PKR' }); });

export const transactions = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 10);
  const filter = { userId: req.user._id };
  const [rows, total] = await Promise.all([WalletTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), WalletTransaction.countDocuments(filter)]);
  ok(res, rows, pageMeta(page, limit, total));
});

// Body carries ONLY bookingId. The amount is never read from the client.
export const pay = asyncHandler(async (req, res) => {
  const key = req.get('idempotency-key') || req.body.idempotencyKey;
  if (typeof key !== 'string' || key.length < 8 || key.length > 100) throw new ApiError(400, 'An Idempotency-Key (8-100 chars) is required');
  const { payment, replay } = await payBooking(req.user, req.body.bookingId, key);
  ok(res, { id: payment._id, receiptNumber: payment.receiptNumber, amount: payment.amount, status: payment.status, replay }, undefined, replay ? 200 : 201);
});

export const receipt = asyncHandler(async (req, res) => {
  const p = await Payment.findById(req.params.id).populate({ path: 'bookingId', populate: { path: 'categoryId', select: 'nameEn nameUr' } }).lean();
  // Customers see only their own receipts; admins may see all. Everyone else gets a 404.
  if (!p || (req.user.role !== 'ADMIN' && String(p.customerId) !== String(req.user._id))) throw new ApiError(404, 'Receipt not found');
  const [customer, provider] = await Promise.all([User.findById(p.customerId).select('name'), User.findById(p.providerId).select('name')]);
  ok(res, {
    id: p._id, receiptNumber: p.receiptNumber, trackingNumber: p.bookingId.trackingNumber, customerName: customer?.name, providerName: provider?.name,
    service: p.bookingId.categoryId, amount: p.amount, currency: 'PKR', method: 'Sahulat Wallet', paidAt: p.paidAt, transactionRef: p.transactionRef, status: p.status,
    trackUrl: `${env.clientUrl}/track/${p.bookingId.trackingNumber}`, // encoded in the receipt QR code
  });
});
