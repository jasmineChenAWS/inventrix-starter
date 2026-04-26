/**
 * Centralised Error Handling Middleware
 *
 * Custom error classes for every HTTP error category.
 * Route handlers throw these instead of manually calling res.status().json().
 * The global error handler catches them and returns safe JSON responses.
 */

import { Request, Response, NextFunction } from 'express';

export class AppError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource', id?: string | number) {
    const msg = id ? `${resource} with id '${id}' not found` : `${resource} not found`;
    super(msg, 404, 'NOT_FOUND');
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends AppError {
  details: string[];
  constructor(message = 'Validation failed', details: string[] = []) {
    super(message, 400, 'VALIDATION_ERROR');
    this.name = 'ValidationError';
    this.details = details;
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict') {
    super(message, 409, 'CONFLICT');
    this.name = 'ConflictError';
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'UNAUTHORIZED');
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Access denied') {
    super(message, 403, 'FORBIDDEN');
    this.name = 'ForbiddenError';
  }
}

export class InsufficientStockError extends AppError {
  constructor(productName: string) {
    super(`Insufficient stock for product ${productName}`, 400, 'INSUFFICIENT_STOCK');
    this.name = 'InsufficientStockError';
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests, please try again later') {
    super(message, 429, 'RATE_LIMITED');
    this.name = 'RateLimitError';
  }
}

/**
 * Global error handler — must be registered last with app.use().
 */
export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ValidationError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details.length > 0 && { details: err.details }),
    });
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }

  // JSON parse errors from express.json()
  if ((err as any).type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request body', code: 'INVALID_JSON' });
  }

  // Body too large
  if ((err as any).type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large', code: 'PAYLOAD_TOO_LARGE' });
  }

  // Unexpected error — log safely, return generic message
  console.error('Unhandled error:', err.name, err.message);
  return res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
}

/**
 * 404 catch-all for unmatched routes.
 */
export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: 'Route not found', code: 'ROUTE_NOT_FOUND' });
}
