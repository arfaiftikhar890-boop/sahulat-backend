import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import mongoSanitize from 'express-mongo-sanitize';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import routes from './routes/index.js';
import { notFound, errorHandler } from './middleware/error.js';

const app = express();
app.set('trust proxy', 1); // Render/Heroku-style proxies: needed for correct client IPs and secure cookies
app.use(helmet());
app.use(cors({
  origin: (origin, cb) => (!origin || env.corsOrigins.includes(origin) ? cb(null, true) : cb(new Error('Not allowed by CORS'))), // allow-list only
  credentials: true,
}));
if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev')); // request line only: no bodies, cookies or passwords are logged
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(mongoSanitize()); // strips keys starting with $ or containing . (NoSQL injection)
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: env.isTest ? 100000 : 600, standardHeaders: true, legacyHeaders: false }));

app.get('/', (_req, res) => res.json({ name: 'Sahulat API', status: 'ok' }));
app.use('/api', routes);
app.use(notFound);
app.use(errorHandler);

export default app;
