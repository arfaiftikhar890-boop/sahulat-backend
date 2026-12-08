// Central place for configuration. Secrets only ever come from environment variables.
import 'dotenv/config';

const nodeEnv = process.env.NODE_ENV || 'development';
const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv,
  isProd: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1d',
  cookieName: process.env.COOKIE_NAME || 'sahulat_token',
  csrfSecret: process.env.CSRF_SECRET || process.env.JWT_SECRET,
  clientUrl,
  corsOrigins: [clientUrl, ...(process.env.CORS_EXTRA_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean)],
  adminInviteCode: process.env.ADMIN_INVITE_CODE,
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 5,
  welcomeBonus: Number(process.env.WELCOME_BONUS ?? 5000),
};

export function assertEnv() {
  const missing = ['MONGODB_URI', 'JWT_SECRET'].filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  if (env.isProd && env.jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters in production');
}
