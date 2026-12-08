import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as auth from '../controllers/authController.js';
import * as user from '../controllers/userController.js';
import * as service from '../controllers/serviceController.js';
import * as provider from '../controllers/providerController.js';
import * as booking from '../controllers/bookingController.js';
import * as payment from '../controllers/paymentController.js';
import * as notification from '../controllers/notificationController.js';
import * as review from '../controllers/reviewController.js';
import * as admin from '../controllers/adminController.js';
import { authenticateUser, authorizeRoles, checkBookingOwnership, checkProviderOwnership } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { providerUpload, verifyFileSignatures } from '../middleware/upload.js';
import * as v from '../validators/index.js';
import { env } from '../config/env.js';
import { ok } from '../utils/helpers.js';

const r = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: env.isTest ? 1000 : 20, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts. Try again in a few minutes.' } });
const publicLimiter = rateLimit({ windowMs: 60 * 1000, limit: env.isTest ? 1000 : 60, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many requests.' } });
const needAuth = [authenticateUser];
const CUSTOMER = [authenticateUser, authorizeRoles('CUSTOMER')];
const PROVIDER = [authenticateUser, authorizeRoles('PROVIDER')];
const ADMIN = [authenticateUser, authorizeRoles('ADMIN')];

r.get('/health', (_req, res) => ok(res, { status: 'ok', time: new Date().toISOString() }));

// AUTH
r.post('/auth/register', authLimiter, v.registerRules, validate, auth.register);
r.post('/auth/login', authLimiter, v.loginRules, validate, auth.login);
r.post('/auth/logout', auth.logout);
r.get('/auth/me', needAuth, auth.me);
r.get('/auth/socket-token', needAuth, auth.socketToken);
r.post('/auth/admin-register', authLimiter, v.adminRegisterRules, validate, auth.adminRegister);

// USERS
r.get('/users/profile', needAuth, user.getProfile);
r.put('/users/profile', needAuth, v.profileRules, validate, user.updateProfile);

// SERVICES
r.get('/services', publicLimiter, service.listServices);
r.get('/services/:id', publicLimiter, v.idParam(), validate, service.getService);
r.post('/services', ADMIN, v.serviceRules, validate, service.createService);
r.put('/services/:id', ADMIN, v.idParam(), v.serviceUpdateRules, validate, service.updateService);

// PROVIDERS (static paths first, then :id)
r.get('/providers', publicLimiter, provider.listProviders);
r.post('/providers/apply', PROVIDER, providerUpload, verifyFileSignatures, v.providerApplyRules, validate, provider.apply);
r.get('/providers/profile', PROVIDER, checkProviderOwnership, provider.getMyProfile);
r.put('/providers/profile', PROVIDER, checkProviderOwnership, v.providerProfileRules, validate, provider.updateMyProfile);
r.get('/providers/jobs', PROVIDER, checkProviderOwnership, provider.myJobs);
r.get('/providers/dashboard', PROVIDER, checkProviderOwnership, provider.dashboard);
r.get('/providers/earnings', PROVIDER, provider.earnings);
r.get('/providers/:id/public', publicLimiter, v.idParam(), validate, provider.publicProfile);

// BOOKINGS
r.post('/bookings', CUSTOMER, v.bookingRules, validate, booking.create);
r.get('/bookings/my', CUSTOMER, booking.myBookings);
r.get('/bookings/track/:trackingNumber', publicLimiter, booking.track);
r.get('/bookings/:id', needAuth, v.idParam(), validate, checkBookingOwnership, booking.getOne);
r.patch('/bookings/:id/status', needAuth, v.idParam(), v.statusRules, validate, checkBookingOwnership, booking.updateStatus);
r.post('/bookings/:id/decline', PROVIDER, v.idParam(), validate, checkBookingOwnership, booking.decline);

// WALLET & PAYMENTS (customers only)
r.get('/wallet', CUSTOMER, payment.getWallet);
r.get('/wallet/transactions', CUSTOMER, payment.transactions);
r.post('/payments', CUSTOMER, v.paymentRules, validate, payment.pay);
r.get('/payments/:id/receipt', authenticateUser, authorizeRoles('CUSTOMER', 'ADMIN'), v.idParam(), validate, payment.receipt);

// NOTIFICATIONS
r.get('/notifications', needAuth, notification.list);
r.patch('/notifications/read-all', needAuth, notification.markAllRead);
r.patch('/notifications/:id/read', needAuth, v.idParam(), validate, notification.markRead);

// REVIEWS
r.post('/reviews', CUSTOMER, v.reviewRules, validate, review.createReview);
r.get('/reviews/provider/:providerId', publicLimiter, v.idParam('providerId'), validate, review.providerReviews);

// ADMIN
r.get('/admin/dashboard', ADMIN, admin.dashboard);
r.get('/admin/bookings', ADMIN, admin.bookings);
r.get('/admin/analytics', ADMIN, admin.analytics);
r.get('/admin/users', ADMIN, admin.users);
r.patch('/admin/users/:id/status', ADMIN, v.idParam(), v.suspendRules, validate, admin.setUserStatus);
r.post('/admin/users/:id/wallet-topup', ADMIN, v.idParam(), v.topupRules, validate, admin.topupWallet);
r.get('/admin/providers', ADMIN, admin.providers);
r.get('/admin/providers/pending', ADMIN, admin.pendingProviders);
r.get('/admin/providers/:id', ADMIN, v.idParam(), validate, admin.providerDetail);
r.patch('/admin/providers/:id/verify', ADMIN, v.idParam(), validate, admin.verifyProvider);
r.patch('/admin/providers/:id/reject', ADMIN, v.idParam(), v.rejectRules, validate, admin.rejectProvider);
r.patch('/admin/providers/:id/suspend', ADMIN, v.idParam(), v.suspendRules, validate, admin.suspendProvider);
r.get('/admin/reports', ADMIN, (_req, res) => ok(res, ['bookings', 'revenue', 'providers']));
r.get('/admin/reports/:type', ADMIN, admin.reports);
r.get('/admin/audit-logs', ADMIN, admin.auditLogs);

export default r;
