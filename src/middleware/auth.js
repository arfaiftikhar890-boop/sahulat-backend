import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { env } from '../config/env.js';
import User from '../models/User.js';
import Booking from '../models/Booking.js';
import ProviderProfile from '../models/ProviderProfile.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/helpers.js';
import { canSeeOpenBooking } from '../services/providerService.js';

// CSRF token = HMAC(secret, jwt). Stateless: the client receives it in the login/me response
// body and sends it back in the X-CSRF-Token header on every state-changing request.
export const csrfTokenFor = (jwtString) => crypto.createHmac('sha256', env.csrfSecret).update(jwtString).digest('hex');

const safeEqual = (a = '', b = '') => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export const cookieOptions = () => ({
  httpOnly: true,
  secure: env.isProd,
  sameSite: env.isProd ? 'none' : 'lax', // 'none' is needed when Vercel and the API are on different domains
  maxAge: 24 * 60 * 60 * 1000,
  path: '/',
});

export const signAuthToken = (user) => jwt.sign({ sub: String(user._id) }, env.jwtSecret, { expiresIn: env.jwtExpiresIn, algorithm: 'HS256' });

// 1) verifies the JWT cookie, 2) loads the user from the DB (role comes from the DB, never from the token),
// 3) rejects suspended accounts, 4) enforces CSRF on unsafe methods.
export const authenticateUser = asyncHandler(async (req, _res, next) => {
  const token = req.cookies?.[env.cookieName];
  if (!token) throw new ApiError(401, 'Authentication required');
  let payload;
  try { payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] }); } catch { throw new ApiError(401, 'Invalid or expired session'); }
  if (payload.purpose) throw new ApiError(401, 'Invalid session');
  const user = await User.findById(payload.sub);
  if (!user) throw new ApiError(401, 'Invalid or expired session');
  if (!user.isActive) throw new ApiError(403, 'Your account has been suspended');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !safeEqual(req.get('x-csrf-token'), csrfTokenFor(token))) {
    throw new ApiError(403, 'Invalid CSRF token');
  }
  req.user = user; req.token = token;
  next();
});

export const authorizeRoles = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(new ApiError(403, 'You do not have permission to do this'));
  next();
};

// Loads the booking and checks the caller may touch it. Attaches it as req.booking.
export const checkBookingOwnership = asyncHandler(async (req, _res, next) => {
  const booking = await Booking.findById(req.params.id);
  if (!booking) throw new ApiError(404, 'Booking not found');
  const u = req.user;
  let allowed = false;
  if (u.role === 'ADMIN') allowed = true;
  else if (u.role === 'CUSTOMER') allowed = booking.customerId.equals(u._id);
  else if (u.role === 'PROVIDER') {
    allowed = booking.providerId ? booking.providerId.equals(u._id)
      : booking.status === 'REQUESTED' && (await canSeeOpenBooking(u._id, booking)); // open request they are eligible for
  }
  if (!allowed) throw new ApiError(404, 'Booking not found'); // 404 so ids can't be probed
  req.booking = booking;
  next();
});

// Providers may only act on their own profile (admins may view any). Attaches req.providerProfile.
export const checkProviderOwnership = asyncHandler(async (req, _res, next) => {
  const filter = req.params.id && req.user.role === 'ADMIN' ? { _id: req.params.id } : { userId: req.user._id };
  const profile = await ProviderProfile.findOne(filter);
  if (req.params.id && req.user.role !== 'ADMIN' && profile && String(profile._id) !== req.params.id) throw new ApiError(403, 'Not your profile');
  req.providerProfile = profile; // may be null before the provider applies
  next();
});
