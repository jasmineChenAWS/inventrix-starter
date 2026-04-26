/**
 * Centralised Configuration
 *
 * Single source of truth for all environment-based settings.
 * Validates required values at startup — fail fast, not at request time.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`FATAL: ${name} environment variable is required. Exiting.`);
    process.exit(1);
  }
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed)) {
    console.error(`FATAL: ${name} must be a valid integer. Got: '${raw}'`);
    process.exit(1);
  }
  return parsed;
}

const config = {
  // ---- Server ----
  port: optionalInt('PORT', 3000),
  nodeEnv: optional('NODE_ENV', 'development'),

  // ---- Auth ----
  jwtSecret: required('JWT_SECRET'),
  accessTokenExpiry: optional('ACCESS_TOKEN_EXPIRY', '15m'),
  refreshTokenExpiryDays: optionalInt('REFRESH_TOKEN_EXPIRY_DAYS', 7),

  // ---- CORS ----
  allowedOrigin: optional('ALLOWED_ORIGIN', 'http://localhost:5173'),

  // ---- Rate limiting ----
  rateLimitWindowMs: optionalInt('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  rateLimitMax: optionalInt('RATE_LIMIT_MAX', 100),
  authRateLimitMax: optionalInt('AUTH_RATE_LIMIT_MAX', 20),

  // ---- Brute-force ----
  maxLoginAttempts: optionalInt('MAX_LOGIN_ATTEMPTS', 5),
  loginLockoutMs: optionalInt('LOGIN_LOCKOUT_MS', 15 * 60 * 1000),

  // ---- AWS ----
  awsRegion: optional('AWS_REGION', 'ap-southeast-2'),

  // ---- Database ----
  dbPath: optional('DB_PATH', 'inventrix.db'),

  // ---- Derived ----
  get isProduction() { return this.nodeEnv === 'production'; },
  get refreshTokenExpiryMs() { return this.refreshTokenExpiryDays * 24 * 60 * 60 * 1000; },
} as const;

export default config;
