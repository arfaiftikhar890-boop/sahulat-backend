import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { emitToUser, emitToAdmins } from '../sockets/io.js';

// Persist first (MongoDB is the source of truth), then push in real time.
export async function notify(userIds, tpl) {
  const ids = [...new Set(userIds.filter(Boolean).map(String))];
  if (!ids.length) return [];
  const docs = await Notification.insertMany(ids.map((userId) => ({ userId, ...tpl })));
  docs.forEach((d) => emitToUser(d.userId, 'notification:new', d.toJSON()));
  return docs;
}
export const adminIds = async () => (await User.find({ role: 'ADMIN', isActive: true }).select('_id').lean()).map((u) => u._id);
export const notifyAdmins = async (tpl) => notify(await adminIds(), tpl);

export function emitBooking(booking, extraUserIds = []) {
  const payload = { bookingId: booking._id, trackingNumber: booking.trackingNumber, status: booking.status, paymentStatus: booking.paymentStatus, updatedAt: booking.updatedAt };
  [booking.customerId, booking.providerId, ...extraUserIds].filter(Boolean).forEach((id) => emitToUser(id, 'booking:updated', payload));
  emitToAdmins('marketplace:activity', payload);
}
