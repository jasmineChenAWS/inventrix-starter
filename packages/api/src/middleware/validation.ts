/**
 * Input Validation Schemas (Zod)
 *
 * Centralised schemas for every endpoint that accepts user input.
 */

import { z } from 'zod';
import { Request, Response, NextFunction } from 'express';

// ---- Auth ----
export const loginSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(1, 'Password is required'),
});

export const registerSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one digit')
    .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(100, 'Name cannot exceed 100 characters'),
});

// ---- Products ----
export const createProductSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  description: z.string().trim().max(2000).default(''),
  price: z.number().positive('Price must be positive').max(999999.99),
  stock: z.number().int().min(0, 'Stock cannot be negative').max(999999),
  image_url: z.string().max(500).optional(),
});

export const updateProductSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  price: z.number().positive().max(999999.99).optional(),
  stock: z.number().int().min(0).max(999999).optional(),
  image_url: z.string().max(500).optional(),
});

// ---- Orders ----
export const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        product_id: z.number().int().positive(),
        quantity: z.number().int().min(1).max(100),
      })
    )
    .min(1, 'At least one item is required')
    .max(50, 'Cannot exceed 50 items per order'),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(['pending', 'processing', 'shipped', 'delivered', 'cancelled']),
});

// ---- Shared ----
export const idParamSchema = z.object({
  id: z.string().regex(/^\d+$/, 'ID must be a number'),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// ---- Image generation ----
export const generateImageSchema = z.object({
  productName: z.string().trim().min(1).max(200),
  description: z.string().trim().max(500).default(''),
});

/**
 * Express middleware factory that validates req.body against a Zod schema.
 */
export function validateBody(schema: z.ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const messages = result.error.errors.map((e) => e.message);
      return res.status(400).json({ error: 'Validation failed', details: messages });
    }
    req.body = result.data;
    next();
  };
}

/**
 * Validates req.params against a Zod schema.
 */
export function validateParams(schema: z.ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      const messages = result.error.errors.map((e) => e.message);
      return res.status(400).json({ error: 'Validation failed', details: messages });
    }
    next();
  };
}

/**
 * Validates req.query against a Zod schema and attaches parsed values.
 */
export function validateQuery(schema: z.ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      const messages = result.error.errors.map((e) => e.message);
      return res.status(400).json({ error: 'Validation failed', details: messages });
    }
    (req as any).pagination = result.data;
    next();
  };
}
