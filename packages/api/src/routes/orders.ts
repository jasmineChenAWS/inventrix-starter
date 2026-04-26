/**
 * Order Routes — list, get, create, update status
 *
 * All endpoints require authentication.
 * Order creation uses a DB transaction with inventory change tracking.
 * Customers can only see their own orders; admins see all.
 * List endpoint is paginated.
 */

import { Router } from 'express';
import db from '../db.js';
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth.js';
import { NotFoundError, ForbiddenError, InsufficientStockError } from '../middleware/errors.js';
import {
  createOrderSchema,
  updateOrderStatusSchema,
  idParamSchema,
  paginationSchema,
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validation.js';

const router = Router();

// GET /orders — authenticated, paginated; admin sees all, customer sees own
router.get('/', authenticate, validateQuery(paginationSchema), (req: AuthRequest, res, next) => {
  try {
    const { page, limit } = (req as any).pagination;
    const offset = (page - 1) * limit;

    let total: number;
    let orders;

    if (req.user?.role === 'admin') {
      total = (db.prepare('SELECT COUNT(*) as count FROM orders').get() as any).count;
      orders = db
        .prepare(
          `SELECT o.*, u.name as user_name, u.email as user_email
           FROM orders o
           JOIN users u ON o.user_id = u.id
           ORDER BY o.created_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(limit, offset);
    } else {
      total = (db.prepare('SELECT COUNT(*) as count FROM orders WHERE user_id = ?').get(req.user!.id) as any).count;
      orders = db
        .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
        .all(req.user!.id, limit, offset);
    }

    res.json({
      items: orders,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
});

// GET /orders/:id — authenticated; ownership check for customers
router.get('/:id', authenticate, validateParams(idParamSchema), (req: AuthRequest, res, next) => {
  try {
    const order = db
      .prepare(
        `SELECT o.*, u.name as user_name, u.email as user_email
         FROM orders o
         JOIN users u ON o.user_id = u.id
         WHERE o.id = ?`
      )
      .get(req.params.id) as any;

    if (!order) throw new NotFoundError('Order', req.params.id);

    if (req.user?.role !== 'admin' && order.user_id !== req.user?.id) {
      throw new ForbiddenError('You can only view your own orders');
    }

    const items = db
      .prepare(
        `SELECT oi.*, p.name as product_name
         FROM order_items oi
         JOIN products p ON oi.product_id = p.id
         WHERE oi.order_id = ?`
      )
      .all(req.params.id);

    res.json({ ...order, items });
  } catch (err) {
    next(err);
  }
});

// POST /orders — authenticated; transactional with inventory tracking
router.post('/', authenticate, validateBody(createOrderSchema), (req: AuthRequest, res, next) => {
  try {
    const { items } = req.body;

    const createOrder = db.transaction(() => {
      let subtotal = 0;
      const productUpdates: { id: number; quantity: number; price: number; name: string; stockBefore: number }[] = [];

      for (const item of items) {
        const product = db
          .prepare('SELECT * FROM products WHERE id = ?')
          .get(item.product_id) as any;

        if (!product) throw new NotFoundError('Product', item.product_id);

        if (product.stock < item.quantity) {
          throw new InsufficientStockError(product.name);
        }

        subtotal += product.price * item.quantity;
        productUpdates.push({
          id: item.product_id,
          quantity: item.quantity,
          price: product.price,
          name: product.name,
          stockBefore: product.stock,
        });
      }

      const gst = Math.round(subtotal * 0.1 * 100) / 100;
      const total = Math.round((subtotal + gst) * 100) / 100;

      const orderResult = db
        .prepare('INSERT INTO orders (user_id, subtotal, gst, total, status) VALUES (?, ?, ?, ?, ?)')
        .run(req.user!.id, subtotal, gst, total, 'pending');

      const orderId = orderResult.lastInsertRowid;

      const insertItem = db.prepare(
        'INSERT INTO order_items (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)'
      );
      const updateStock = db.prepare(
        'UPDATE products SET stock = stock - ? WHERE id = ?'
      );
      const trackInventory = db.prepare(
        `INSERT INTO inventory_changes
         (product_id, user_id, change_type, quantity_before, quantity_after, quantity_delta, reference_type, reference_id)
         VALUES (?, ?, 'order', ?, ?, ?, 'order', ?)`
      );

      for (const update of productUpdates) {
        insertItem.run(orderId, update.id, update.quantity, update.price);
        updateStock.run(update.quantity, update.id);
        trackInventory.run(
          update.id,
          req.user!.id,
          update.stockBefore,
          update.stockBefore - update.quantity,
          -update.quantity,
          orderId
        );
      }

      return { id: orderId, subtotal, gst, total, status: 'pending' };
    });

    const order = createOrder();
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

// PATCH /orders/:id/status — admin only
router.patch(
  '/:id/status',
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  validateBody(updateOrderStatusSchema),
  (req: AuthRequest, res, next) => {
    try {
      const existing = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(req.params.id) as any;
      if (!existing) throw new NotFoundError('Order', req.params.id);

      const { status } = req.body;
      db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, req.params.id);
      res.json({ id: Number(req.params.id), status });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
