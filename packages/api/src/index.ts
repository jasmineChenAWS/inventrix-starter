/**
 * Inventrix API — Express entry point
 *
 * Security layers:
 *  - Helmet (security headers)
 *  - CORS (strict origin from config)
 *  - Rate limiting (global + stricter on auth)
 *  - Body size limit (1 MB)
 *  - Audit logging on all mutating requests
 *  - Global error handler (no stack trace leaks)
 *
 * Health check at /health for ALB target group monitoring.
 */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import config from './config.js';
import db, { initDb } from './db.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { auditLogger } from './middleware/audit.js';
import authRoutes from './routes/auth.js';
import productsRoutes from './routes/products.js';
import ordersRoutes from './routes/orders.js';
import analyticsRoutes from './routes/analytics.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// ---- Trust proxy (required behind ALB/nginx for correct req.ip) ----
app.set('trust proxy', 1);

// ---- Security middleware ----
app.use(helmet());
app.use(
  cors({
    origin: config.allowedOrigin,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
);

// Global rate limit
app.use(
  rateLimit({
    windowMs: config.rateLimitWindowMs,
    max: config.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later', code: 'RATE_LIMITED' },
  })
);

// Stricter rate limit on auth endpoints
const authLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: config.authRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again later', code: 'RATE_LIMITED' },
});

app.use(express.json({ limit: '1mb' }));

// ---- Static files ----
app.use('/images', express.static(path.join(__dirname, '../public/images')));

// ---- Database ----
initDb();

// ---- Health check (before logging/auth — must be lightweight) ----
app.get('/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || '2.0.0',
      uptime: Math.floor(process.uptime()),
      db: 'connected',
    });
  } catch {
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      db: 'error',
    });
  }
});

// ---- Safe request logging (no PII) ----
app.use((req, _res, next) => {
  // Skip health check noise
  if (req.path === '/health') return next();
  console.log(JSON.stringify({
    method: req.method,
    path: req.path,
    timestamp: new Date().toISOString(),
    ...(config.isProduction && { ip: req.ip }),
  }));
  next();
});

// ---- Audit logging (mutating requests) ----
app.use(auditLogger);

// ---- Routes ----
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/products', productsRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/analytics', analyticsRoutes);

// ---- Error handling (must be last) ----
app.use(notFoundHandler);
app.use(errorHandler);

app.listen(config.port, () => {
  console.log(`Inventrix API running on port ${config.port} [${config.nodeEnv}]`);
});

export default app;
