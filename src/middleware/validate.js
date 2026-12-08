import { validationResult } from 'express-validator';
import { ApiError } from '../utils/ApiError.js';

export const validate = (req, _res, next) => {
  const r = validationResult(req);
  if (r.isEmpty()) return next();
  next(new ApiError(422, 'Validation failed', r.array().map((e) => ({ field: e.path, message: e.msg }))));
};
