/**
 * Product Routes — CRUD + image generation
 *
 * Public: list (paginated), get by ID
 * Admin-only: create, update, delete, generate image
 * All stock changes tracked in inventory_changes table.
 */

import { Router } from 'express';
import db from '../db.js';
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth.js';
import { NotFoundError } from '../middleware/errors.js';
import { generateProductImage } from '../services/imageGenerator.js';
import {
  createProductSchema,
  updateProductSchema,
  idParamSchema,
  paginationSchema,
  generateImageSchema,
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validation.js';

const router = Router();

// GET /products — public, paginated
router.get('/', validateQuery(paginationSchema), (req, res, next) => {
  try {
    const { page, limit } = (req as any).pagination;
    const offset = (page - 1) * limit;

    const total = (db.prepare('SELECT COUNT(*) as count FROM products').get() as any).count;
    const products = db
      .prepare('SELECT * FROM products ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .all(limit, offset);

    res.json({
      items: products,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
});

// GET /products/:id — public
router.get('/:id', validateParams(idParamSchema), (req, res, next) => {
  try {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
    if (!product) throw new NotFoundError('Product', req.params.id);
    res.json(product);
  } catch (err) {
    next(err);
  }
});

// POST /products — admin only
router.post(
  '/',
  authenticate,
  requireAdmin,
  validateBody(createProductSchema),
  (req: AuthRequest, res, next) => {
    try {
      const { name, description, price, stock, image_url } = req.body;

      const createProduct = db.transaction(() => {
        const result = db
          .prepare('INSERT INTO products (name, description, price, stock, image_url) VALUES (?, ?, ?, ?, ?)')
          .run(name, description, price, stock, image_url ?? null);

        const productId = result.lastInsertRowid;

        // Track initial stock as an adjustment
        if (stock > 0) {
          db.prepare(
            `INSERT INTO inventory_changes
             (product_id, user_id, change_type, quantity_before, quantity_after, quantity_delta, reason)
             VALUES (?, ?, 'adjustment', 0, ?, ?, 'Initial stock on product creation')`
          ).run(productId, req.user!.id, stock, stock);
        }

        return productId;
      });

      const productId = createProduct();

      res.status(201).json({
        id: productId,
        name, description, price, stock,
        image_url: image_url ?? null,
      });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /products/:id — admin only, tracks stock changes
router.put(
  '/:id',
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  validateBody(updateProductSchema),
  (req: AuthRequest, res, next) => {
    try {
      const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id) as any;
      if (!existing) throw new NotFoundError('Product', req.params.id);

      const { name, description, price, stock, image_url } = req.body;
      const newStock = stock ?? existing.stock;

      const updateProduct = db.transaction(() => {
        db.prepare(
          'UPDATE products SET name = ?, description = ?, price = ?, stock = ?, image_url = ? WHERE id = ?'
        ).run(
          name ?? existing.name,
          description ?? existing.description,
          price ?? existing.price,
          newStock,
          image_url ?? existing.image_url,
          req.params.id
        );

        // Track stock change if it actually changed
        if (stock !== undefined && stock !== existing.stock) {
          db.prepare(
            `INSERT INTO inventory_changes
             (product_id, user_id, change_type, quantity_before, quantity_after, quantity_delta, reason)
             VALUES (?, ?, 'adjustment', ?, ?, ?, 'Manual stock update')`
          ).run(
            req.params.id,
            req.user!.id,
            existing.stock,
            stock,
            stock - existing.stock
          );
        }
      });

      updateProduct();

      res.json({
        id: Number(req.params.id),
        name: name ?? existing.name,
        description: description ?? existing.description,
        price: price ?? existing.price,
        stock: newStock,
        image_url: image_url ?? existing.image_url,
      });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /products/:id — admin only
router.delete(
  '/:id',
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  (req: AuthRequest, res, next) => {
    try {
      const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(req.params.id);
      if (!existing) throw new NotFoundError('Product', req.params.id);
      db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  }
);

// POST /products/generate-image — admin only
router.post(
  '/generate-image',
  authenticate,
  requireAdmin,
  validateBody(generateImageSchema),
  async (req: AuthRequest, res, next) => {
    try {
      const { productName, description } = req.body;
      const imageUrl = await generateProductImage(productName, description);
      res.json({ imageUrl });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
