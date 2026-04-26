/**
 * Audit Logging Middleware
 *
 * Records who did what, when, and from where for compliance
 * and incident response. Logs to the audit_log SQLite table.
 *
 * Only logs mutating requests (POST, PUT, PATCH, DELETE).
 * Never logs request bodies (may contain PII/passwords).
 */

import { Response, NextFunction } from 'express';
import db from '../db.js';
import { AuthRequest } from './auth.js';

export function auditLogger(req: AuthRequest, res: Response, next: NextFunction) {
  // Only audit mutating operations
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return next();
  }

  // Capture response to log after completion
  const originalJson = res.json.bind(res);
  res.json = (body: any) => {
    const userId = req.user?.id ?? null;
    const action = `${req.method} ${req.path}`;
    const statusCode = res.statusCode;
    const ip = req.ip || 'unknown';

    try {
      db.prepare(
        'INSERT INTO audit_log (user_id, action, resource_type, resource_id, detail, ip_address) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        userId,
        action,
        extractResourceType(req.path),
        extractResourceId(req.path),
        JSON.stringify({ statusCode }),
        ip
      );
    } catch (err) {
      // Never let audit logging break the request
      console.error('Audit log write failed:', (err as Error).message);
    }

    return originalJson(body);
  };

  next();
}

function extractResourceType(path: string): string {
  const segments = path.split('/').filter(Boolean);
  // /api/products/5 → "products", /api/orders/3/status → "orders"
  if (segments[0] === 'api' && segments[1]) return segments[1];
  return segments[0] || 'unknown';
}

function extractResourceId(path: string): string | null {
  const segments = path.split('/').filter(Boolean);
  // /api/products/5 → "5"
  if (segments.length >= 3 && /^\d+$/.test(segments[2])) return segments[2];
  return null;
}
