import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import User from '../models/User.js';
import ProviderProfile from '../models/ProviderProfile.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok } from '../utils/helpers.js';
import { audit } from '../utils/audit.js';
import { cookieOptions, signAuthToken, csrfTokenFor } from '../middleware/auth.js';
import { welcomeCredit } from '../services/paymentService.js';

const HASH_ROUNDS = env.isTest ? 4 : 12;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 4); // keeps login timing similar when the email is unknown

function startSession(res, user, status = 200) {
  const token = signAuthToken(user);
  res.cookie(env.cookieName, token, cookieOptions());
  return ok(res, { user, csrfToken: csrfTokenFor(token) }, undefined, status);
}

async function createUser(data, { wallet }) {
  const session = await mongoose.startSession();
  let user;
  try {
    await session.withTransaction(async () => {
      [user] = await User.create([data], { session });
      if (wallet) await welcomeCredit(user._id, session); // simulated starter balance
    });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'This email is already registered');
    throw e;
  } finally { session.endSession(); }
  return user;
}

export const register = asyncHandler(async (req, res) => {
  const { name, email, password, phone, city, area } = req.body;
  // Role can only ever be CUSTOMER or PROVIDER here (validator enforces it); ADMIN needs the invite code route.
  const role = req.body.role === 'PROVIDER' ? 'PROVIDER' : 'CUSTOMER';
  const user = await createUser({ name, email, phone, city, area, role, passwordHash: await bcrypt.hash(password, HASH_ROUNDS) }, { wallet: role === 'CUSTOMER' });
  startSession(res, user, 201);
});

export const login = asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: req.body.email }).select('+passwordHash');
  const valid = await bcrypt.compare(req.body.password, user?.passwordHash || DUMMY_HASH);
  if (!user || !valid) throw new ApiError(401, 'Invalid email or password');
  if (!user.isActive) throw new ApiError(403, 'Your account has been suspended');
  user.lastLoginAt = new Date();
  await user.save();
  startSession(res, user);
});

export const logout = (req, res) => {
  res.clearCookie(env.cookieName, { ...cookieOptions(), maxAge: undefined });
  ok(res, { loggedOut: true });
};

export const me = asyncHandler(async (req, res) => {
  const profile = req.user.role === 'PROVIDER' ? await ProviderProfile.findOne({ userId: req.user._id }).select('status rejectionReason isSuspended') : null;
  ok(res, { user: req.user, providerProfile: profile, csrfToken: csrfTokenFor(req.token) });
});

// Short-lived token the browser hands to Socket.IO (the httpOnly cookie is not readable by JS).
export const socketToken = (req, res) => {
  ok(res, { token: jwt.sign({ sub: String(req.user._id), purpose: 'socket' }, env.jwtSecret, { expiresIn: '2m', algorithm: 'HS256' }) });
};

export const adminRegister = asyncHandler(async (req, res) => {
  const expected = env.adminInviteCode;
  const given = Buffer.from(String(req.body.inviteCode)); const want = Buffer.from(String(expected || ''));
  if (!expected || given.length !== want.length || !crypto.timingSafeEqual(given, want)) throw new ApiError(403, 'Invalid invite code');
  const { name, email, password } = req.body;
  const user = await createUser({ name, email, role: 'ADMIN', passwordHash: await bcrypt.hash(password, HASH_ROUNDS) }, { wallet: false });
  req.user = user; await audit(req, 'ADMIN_REGISTERED', 'User', user._id);
  startSession(res, user, 201);
});
