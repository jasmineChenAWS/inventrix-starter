/**
 * Auth Routes — Login, Register, Refresh, Logout
 *
 * Security features:
 *  - Brute-force protection (5 failed attempts → 15 min lockout per email)
 *  - Password strength enforcement (uppercase, lowercase, digit, special char)
 *  - Refresh token rotation with family-based revocation
 *  - Audit logging for all auth events
 *  - Short-lived access tokens (15 min) + long-lived refresh tokens (7 days)
 */

import { Router } from 'express';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import config from '../config.js';
import db from '../db.js';
import {
  generateToken,
  generateRefreshToken,
  REFRESH_TOKEN_EXPIRY_MS,
  authenticate,
  AuthRequest,
} from '../middleware/auth.js';
import { ConflictError, RateLimitError } from '../middleware/errors.js';
import { loginSchema, registerSchema, validateBody } from '../middleware/validation.js';

const router = Router();

// ---- Brute-force protection from config ----
const MAX_LOGIN_ATTEMPTS = config.maxLoginAttempts;
const LOCKOUT_WINDOW_MS = config.loginLockoutMs;

/**
 * Check if an email is currently locked out due to too many failed attempts.
 */
function isLockedOut(email: string): boolean {
  const cutoff = new Date(Date.now() - LOCKOUT_WINDOW_MS).toISOString();
  const result = db
    .prepare('SELECT COUNT(*) as count FROM login_attempts WHERE email = ? AND attempted_at > ?')
    .get(email, cutoff) as { count: number };
  return result.count >= MAX_LOGIN_ATTEMPTS;
}

/**
 * Record a failed login attempt.
 */
function recordFailedAttempt(email: string, ip: string): void {
  db.prepare('INSERT INTO login_attempts (email, ip_address) VALUES (?, ?)').run(email, ip);
}

/**
 * Clear failed attempts after successful login.
 */
function clearFailedAttempts(email: string): void {
  db.prepare('DELETE FROM login_attempts WHERE email = ?').run(email);
}

/**
 * Write an entry to the audit log.
 */
function audit(userId: number | null, action: string, detail: string, ip: string): void {
  db.prepare(
    'INSERT INTO audit_log (user_id, action, resource_type, detail, ip_address) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, action, 'auth', detail, ip);
}

// ---- POST /api/auth/login ----
router.post('/login', validateBody(loginSchema), (req, res, next) => {
  try {
    const { email, password } = req.body;
    const ip = req.ip || 'unknown';

    // Brute-force check
    if (isLockedOut(email)) {
      audit(null, 'LOGIN_LOCKED', `Locked out email: ${email}`, ip);
      return res.status(429).json({
        error: 'Too many failed login attempts. Please try again in 15 minutes.',
      });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as any;

    if (!user || !bcrypt.compareSync(password, user.password)) {
      recordFailedAttempt(email, ip);
      audit(user?.id ?? null, 'LOGIN_FAILED', `Failed login for: ${email}`, ip);
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Success — clear failed attempts
    clearFailedAttempts(email);

    const accessToken = generateToken({ id: user.id, email: user.email, role: user.role });

    // Issue refresh token
    const refreshTokenValue = generateRefreshToken();
    const familyId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS).toISOString();

    db.prepare(
      'INSERT INTO refresh_tokens (id, user_id, family_id, expires_at) VALUES (?, ?, ?, ?)'
    ).run(refreshTokenValue, user.id, familyId, expiresAt);

    audit(user.id, 'LOGIN_SUCCESS', `Successful login`, ip);

    res.json({
      token: accessToken,
      refreshToken: refreshTokenValue,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  } catch (err) {
    next(err);
  }
});

// ---- POST /api/auth/register ----
router.post('/register', validateBody(registerSchema), (req, res, next) => {
  try {
    const { email, password, name } = req.body;
    const ip = req.ip || 'unknown';

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const hashedPassword = bcrypt.hashSync(password, 12);
    const result = db
      .prepare('INSERT INTO users (email, password, name, role) VALUES (?, ?, ?, ?)')
      .run(email, hashedPassword, name, 'customer');

    const userId = result.lastInsertRowid as number;
    const accessToken = generateToken({ id: userId, email, role: 'customer' });

    // Issue refresh token
    const refreshTokenValue = generateRefreshToken();
    const familyId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS).toISOString();

    db.prepare(
      'INSERT INTO refresh_tokens (id, user_id, family_id, expires_at) VALUES (?, ?, ?, ?)'
    ).run(refreshTokenValue, userId, familyId, expiresAt);

    audit(userId, 'REGISTER', `New account registered`, ip);

    res.status(201).json({
      token: accessToken,
      refreshToken: refreshTokenValue,
      user: { id: userId, email, name, role: 'customer' },
    });
  } catch (err) {
    next(err);
  }
});

// ---- POST /api/auth/refresh ----
router.post('/refresh', (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    const ip = req.ip || 'unknown';

    if (!refreshToken || typeof refreshToken !== 'string') {
      return res.status(400).json({ error: 'Refresh token is required' });
    }

    const stored = db
      .prepare('SELECT * FROM refresh_tokens WHERE id = ?')
      .get(refreshToken) as any;

    if (!stored) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    // If this token was already revoked, it's a reuse attack — revoke the entire family
    if (stored.revoked) {
      db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE family_id = ?').run(stored.family_id);
      audit(stored.user_id, 'REFRESH_TOKEN_REUSE', `Token family revoked: ${stored.family_id}`, ip);
      return res.status(401).json({ error: 'Refresh token reuse detected. All sessions revoked.' });
    }

    // Check expiry
    if (new Date(stored.expires_at) < new Date()) {
      db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE id = ?').run(refreshToken);
      return res.status(401).json({ error: 'Refresh token expired' });
    }

    // Revoke the old token
    db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE id = ?').run(refreshToken);

    // Look up current user (re-validate role from DB, not from old token)
    const user = db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(stored.user_id) as any;
    if (!user) {
      return res.status(401).json({ error: 'User no longer exists' });
    }

    // Issue new pair
    const newAccessToken = generateToken({ id: user.id, email: user.email, role: user.role });
    const newRefreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS).toISOString();

    db.prepare(
      'INSERT INTO refresh_tokens (id, user_id, family_id, expires_at) VALUES (?, ?, ?, ?)'
    ).run(newRefreshToken, user.id, stored.family_id, expiresAt);

    audit(user.id, 'TOKEN_REFRESH', `Token refreshed`, ip);

    res.json({
      token: newAccessToken,
      refreshToken: newRefreshToken,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  } catch (err) {
    next(err);
  }
});

// ---- POST /api/auth/logout ----
router.post('/logout', authenticate, (req: AuthRequest, res, next) => {
  try {
    const ip = req.ip || 'unknown';
    // Revoke all refresh tokens for this user
    db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?').run(req.user!.id);
    audit(req.user!.id, 'LOGOUT', `All sessions revoked`, ip);
    res.json({ message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
