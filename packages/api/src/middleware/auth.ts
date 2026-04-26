/**
 * JWT Authentication Middleware
 *
 * Verifies Bearer tokens and attaches user context to the request.
 * All config sourced from the centralised config module.
 */

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import config from '../config.js';

export interface AuthRequest extends Request {
  user?: { id: number; email: string; role: string };
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
  }

  const token = authHeader.slice(7);

  try {
    const decoded = jwt.verify(token, config.jwtSecret) as { id: number; email: string; role: string };
    req.user = decoded;
    next();
  } catch (err: any) {
    console.warn('JWT verification failed:', err.name);
    return res.status(401).json({ error: 'Invalid or expired token', code: 'UNAUTHORIZED' });
  }
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required', code: 'FORBIDDEN' });
  }
  next();
};

export const generateToken = (user: { id: number; email: string; role: string }): string => {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    config.jwtSecret,
    { expiresIn: config.accessTokenExpiry }
  );
};

export const generateRefreshToken = (): string => {
  return crypto.randomBytes(48).toString('hex');
};

export const REFRESH_TOKEN_EXPIRY_MS = config.refreshTokenExpiryMs;
