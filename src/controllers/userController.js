import User from '../models/User.js';
import { asyncHandler, ok } from '../utils/helpers.js';

export const getProfile = asyncHandler(async (req, res) => ok(res, req.user));

// Whitelist: users can never change role, email, isActive or anything money related here.
export const updateProfile = asyncHandler(async (req, res) => {
  const fields = {};
  for (const k of ['name', 'phone', 'city', 'area', 'address']) if (typeof req.body[k] === 'string') fields[k] = req.body[k];
  const user = await User.findByIdAndUpdate(req.user._id, { $set: fields }, { new: true, runValidators: true });
  ok(res, user);
});
