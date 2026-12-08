import mongoose from 'mongoose';
import crypto from 'crypto';
import Booking from '../models/Booking.js';
import Wallet from '../models/Wallet.js';
import WalletTransaction from '../models/WalletTransaction.js';
import Payment from '../models/Payment.js';
import { nextSeq } from '../models/BookingCounter.js';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';
import { notify, emitBooking } from './notificationService.js';

const PAYABLE = ['ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS', 'COMPLETED'];

export async function getOrCreateWallet(userId) {
  let w = await Wallet.findOne({ userId });
  if (!w) { try { w = await Wallet.create({ userId, balance: 0 }); } catch { w = await Wallet.findOne({ userId }); } }
  return w;
}

// Credits a wallet and writes the ledger row. Must run inside a transaction session.
export async function creditWallet({ userId, amount, reason, reference, bookingId, paymentId, session }) {
  const wallet = await Wallet.findOneAndUpdate({ userId }, { $inc: { balance: amount } }, { new: true, upsert: true, session });
  const [tx] = await WalletTransaction.create([{ walletId: wallet._id, userId, type: 'CREDIT', amount, balanceAfter: wallet.balance, reason, reference, bookingId, paymentId }], { session });
  return { wallet, tx };
}

// The payable amount is ALWAYS booking.price from the database. The client sends only a booking id + idempotency key.
export async function payBooking(customer, bookingId, idempotencyKey) {
  // Idempotency: the same key returns the original result instead of charging twice.
  const existing = await Payment.findOne({ customerId: customer._id, idempotencyKey });
  if (existing) {
    if (String(existing.bookingId) !== String(bookingId)) throw new ApiError(409, 'This idempotency key was used for a different booking');
    if (existing.status === 'FAILED') throw new ApiError(402, 'Insufficient wallet balance');
    return { payment: existing, replay: true };
  }
  const receiptSeq = await nextSeq(`receipt-${new Date().getFullYear()}`);
  const session = await mongoose.startSession();
  let payment; let booking;
  try {
    await session.withTransaction(async () => {
      // Ownership is part of the query: another customer's booking simply "does not exist".
      booking = await Booking.findOne({ _id: bookingId, customerId: customer._id }).session(session);
      if (!booking) throw new ApiError(404, 'Booking not found');
      if (booking.paymentStatus === 'PAID') throw new ApiError(409, 'This booking has already been paid');
      if (!PAYABLE.includes(booking.status) || !booking.providerId) throw new ApiError(400, 'This booking cannot be paid yet. Wait until a provider accepts it.');
      const amount = booking.price;
      // Compare-and-set: only one concurrent request can flip UNPAID -> PAID.
      const flip = await Booking.updateOne({ _id: booking._id, paymentStatus: 'UNPAID' }, { $set: { paymentStatus: 'PAID' } }, { session });
      if (!flip.modifiedCount) throw new ApiError(409, 'This booking has already been paid');
      // Atomic debit: the balance condition and the decrement happen in one operation.
      const wallet = await Wallet.findOneAndUpdate({ userId: customer._id, balance: { $gte: amount } }, { $inc: { balance: -amount } }, { new: true, session });
      if (!wallet) throw new ApiError(402, 'Insufficient wallet balance');
      const paymentId = new mongoose.Types.ObjectId();
      const reference = `WTX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      await WalletTransaction.create([{ walletId: wallet._id, userId: customer._id, type: 'DEBIT', amount, balanceAfter: wallet.balance, reason: 'BOOKING_PAYMENT', reference, bookingId: booking._id, paymentId }], { session });
      [payment] = await Payment.create([{
        _id: paymentId, customerId: customer._id, providerId: booking.providerId, bookingId: booking._id, amount, status: 'SUCCESSFUL', idempotencyKey,
        receiptNumber: `RCPT-${new Date().getFullYear()}-${String(receiptSeq).padStart(6, '0')}`, transactionRef: reference,
        activeKey: String(booking._id), paidAt: new Date(),
      }], { session });
    });
  } catch (e) {
    if (e.status === 402) {
      // Keep a FAILED record for the audit trail (outside the rolled-back transaction).
      await Payment.create({ customerId: customer._id, bookingId, amount: booking?.price || 1, status: 'FAILED', idempotencyKey }).catch(() => {});
    }
    if (e.code === 11000) {
      const again = await Payment.findOne({ customerId: customer._id, idempotencyKey });
      if (again && again.status === 'SUCCESSFUL') return { payment: again, replay: true };
      throw new ApiError(409, 'This booking has already been paid');
    }
    throw e;
  } finally { session.endSession(); }

  const fresh = await Booking.findById(bookingId);
  await notify([booking.providerId], { title: 'Payment received', titleUr: 'ادائیگی موصول ہوئی', message: `Payment of PKR ${payment.amount} received for ${booking.trackingNumber}.`, messageUr: `${booking.trackingNumber} کے لیے PKR ${payment.amount} کی ادائیگی موصول ہوئی۔`, type: 'PAYMENT', bookingId });
  await notify([customer._id], { title: 'Payment successful', titleUr: 'ادائیگی کامیاب', message: `You paid PKR ${payment.amount} for ${booking.trackingNumber}.`, messageUr: `آپ نے ${booking.trackingNumber} کے لیے PKR ${payment.amount} ادا کیے۔`, type: 'PAYMENT', bookingId });
  emitBooking(fresh);
  return { payment, replay: false };
}

// Called inside the cancel transaction. Returns the money to the wallet and keeps the original payment as REFUNDED.
export async function refundBookingPayment(booking, session) {
  if (booking.paymentStatus !== 'PAID') return null;
  const payment = await Payment.findOne({ bookingId: booking._id, status: 'SUCCESSFUL' }).session(session);
  if (!payment) return null;
  await creditWallet({ userId: payment.customerId, amount: payment.amount, reason: 'REFUND', reference: `REF-${payment._id}`, bookingId: booking._id, paymentId: payment._id, session });
  await Payment.updateOne({ _id: payment._id }, { $set: { status: 'REFUNDED', refundedAt: new Date() }, $unset: { activeKey: 1 } }, { session });
  await Booking.updateOne({ _id: booking._id }, { $set: { paymentStatus: 'REFUNDED' } }, { session });
  return payment;
}

export const welcomeCredit = (userId, session) => env.welcomeBonus > 0
  ? creditWallet({ userId, amount: env.welcomeBonus, reason: 'WELCOME_BONUS', reference: `WELCOME-${userId}`, session })
  : Wallet.create([{ userId, balance: 0 }], { session });
