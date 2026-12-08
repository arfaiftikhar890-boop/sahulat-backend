import { env } from '../config/env.js';

export const notFound = (req, res) => res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl.split('?')[0]}` });

// Centralised error handling. Never leaks stack traces or internals to clients.
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, _next) => {
  let status = err.status || 500; let message = err.message; let errors = err.errors;
  if (err.name === 'ValidationError') { status = 422; message = 'Validation failed'; errors = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })); }
  else if (err.name === 'CastError') { status = 400; message = 'Invalid identifier'; }
  else if (err.code === 11000) { status = 409; message = 'A record with these details already exists'; }
  else if (err.name === 'MulterError') { status = 400; message = err.code === 'LIMIT_FILE_SIZE' ? `File too large (max ${env.maxUploadMb} MB)` : 'Upload error'; }
  else if (err.message === 'Not allowed by CORS') { status = 403; }
  else if (!err.isApiError && status === 500) { message = 'Something went wrong. Please try again.'; }
  if (status >= 500 && !env.isTest) console.error(`[${req.method} ${req.originalUrl.split('?')[0]}]`, err.message);
  res.status(status).json({ success: false, message, ...(errors ? { errors } : {}) });
};
