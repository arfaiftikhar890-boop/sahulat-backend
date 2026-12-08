import { body, param } from 'express-validator';
import { SLOTS } from '../utils/helpers.js';
import { STATUSES } from '../models/Booking.js';

// express-validator's isString()/isMongoId() also stop NoSQL-injection objects ({ "$gt": "" }) at the door.
const PK_PHONE = /^(\+?92|0)?3\d{9}$/;
const text = (f, min, max) => body(f).isString().withMessage(`${f} is required`).trim().isLength({ min, max }).withMessage(`${f} must be ${min}-${max} characters`);
const optText = (f, max) => body(f).optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max }).withMessage(`${f} is too long`);

export const idParam = (name = 'id') => param(name).isMongoId().withMessage('Invalid id');

const password = body('password').isString().isLength({ min: 8, max: 72 }).withMessage('Password must be 8-72 characters')
  .matches(/[A-Za-z]/).withMessage('Password needs a letter').matches(/\d/).withMessage('Password needs a number');
const email = body('email').isString().trim().toLowerCase().isEmail().withMessage('Valid email required');
const phone = body('phone').optional({ checkFalsy: true }).isString().trim().matches(PK_PHONE).withMessage('Enter a valid Pakistani mobile number');

export const registerRules = [text('name', 2, 80), email, password, phone,
  body('role').optional().isIn(['CUSTOMER', 'PROVIDER']).withMessage('Invalid role'), optText('city', 60), optText('area', 60)];
export const loginRules = [email, body('password').isString().notEmpty()];
export const adminRegisterRules = [text('name', 2, 80), email, password, body('inviteCode').isString().notEmpty()];

export const profileRules = [body('name').optional().isString().trim().isLength({ min: 2, max: 80 }), phone, optText('city', 60), optText('area', 60), optText('address', 300)];

export const bookingRules = [
  body('categoryId').isMongoId(), body('providerId').optional({ nullable: true, checkFalsy: true }).isMongoId(),
  text('description', 10, 1000), text('address', 5, 300), text('city', 2, 60), text('area', 2, 60),
  body('preferredDate').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Date must be YYYY-MM-DD'),
  body('timeSlot').isIn(SLOTS).withMessage('Choose a valid time slot'), optText('notes', 500),
];
export const statusRules = [body('status').isIn(STATUSES), optText('note', 300)];
export const paymentRules = [body('bookingId').isMongoId()];
export const reviewRules = [body('bookingId').isMongoId(), body('rating').isInt({ min: 1, max: 5 }).toInt(), optText('comment', 500)];

export const providerApplyRules = [text('city', 2, 60), text('area', 2, 60), body('categoryId').isMongoId(),
  body('experienceYears').optional({ checkFalsy: true }).isInt({ min: 0, max: 60 }).toInt(), optText('bio', 600)];
export const providerProfileRules = [optText('city', 60), optText('area', 60), optText('bio', 600),
  body('experienceYears').optional().isInt({ min: 0, max: 60 }).toInt(), body('rate').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0, max: 1000000 }).toInt(),
  body('categoryIds').optional().isArray({ min: 1, max: 12 }), body('categoryIds.*').optional().isMongoId(),
  body('availability').optional().isArray({ max: 14 }), body('availability.*.day').optional().isInt({ min: 0, max: 6 }).toInt(),
  body('availability.*.start').optional().matches(/^\d{2}:\d{2}$/), body('availability.*.end').optional().matches(/^\d{2}:\d{2}$/)];

export const serviceRules = [text('key', 2, 40), text('nameEn', 2, 60), text('nameUr', 2, 60), optText('descriptionEn', 300), optText('descriptionUr', 300),
  optText('icon', 30), body('basePrice').isInt({ min: 0, max: 1000000 }).toInt()];
export const serviceUpdateRules = [body('nameEn').optional().isString().trim().isLength({ min: 2, max: 60 }), body('nameUr').optional().isString().trim().isLength({ min: 2, max: 60 }),
  optText('descriptionEn', 300), optText('descriptionUr', 300), optText('icon', 30), body('basePrice').optional().isInt({ min: 0, max: 1000000 }).toInt(),
  body('isActive').optional().isBoolean().toBoolean()];

export const rejectRules = [body('reason').isString().trim().isLength({ min: 5, max: 300 }).withMessage('Give a reason (5-300 characters)')];
export const suspendRules = [body('suspend').isBoolean().toBoolean(), optText('reason', 300)];
export const topupRules = [body('amount').isInt({ min: 1, max: 1000000 }).toInt()];
