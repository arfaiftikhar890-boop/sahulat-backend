import Notification from '../models/Notification.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok, getPaging, pageMeta } from '../utils/helpers.js';

export const list = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPaging(req, 15);
  const filter = { userId: req.user._id };
  const [rows, total, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments(filter), Notification.countDocuments({ ...filter, isRead: false }),
  ]);
  ok(res, rows, { ...pageMeta(page, limit, total), unread });
});

export const markRead = asyncHandler(async (req, res) => {
  const r = await Notification.updateOne({ _id: req.params.id, userId: req.user._id }, { $set: { isRead: true } }); // userId in filter = ownership check
  if (!r.matchedCount) throw new ApiError(404, 'Notification not found');
  ok(res, { id: req.params.id, isRead: true });
});

export const markAllRead = asyncHandler(async (req, res) => {
  const r = await Notification.updateMany({ userId: req.user._id, isRead: false }, { $set: { isRead: true } });
  ok(res, { updated: r.modifiedCount });
});
