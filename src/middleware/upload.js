import multer from 'multer';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

// Files stay in memory and go straight to Cloudinary: nothing is written to local disk.
export const providerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadMb * 1024 * 1024, files: 7 },
  fileFilter: (_req, file, cb) => (ALLOWED.includes(file.mimetype) ? cb(null, true) : cb(new ApiError(400, 'Only JPG, PNG, WEBP or PDF files are allowed'))),
}).fields([{ name: 'cnic', maxCount: 1 }, { name: 'certificates', maxCount: 5 }, { name: 'profileImage', maxCount: 1 }]);

const SIGNATURES = [
  (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,                    // JPEG
  (b) => b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG',               // PNG
  (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP', // WEBP
  (b) => b.toString('ascii', 0, 4) === '%PDF',                               // PDF
];

// The browser-supplied mimetype can be faked, so also check the real file signature.
export function verifyFileSignatures(req, _res, next) {
  const files = Object.values(req.files || {}).flat();
  for (const f of files) {
    if (!SIGNATURES.some((check) => check(f.buffer))) return next(new ApiError(400, `"${f.originalname}" is not a valid image or PDF`));
  }
  next();
}
