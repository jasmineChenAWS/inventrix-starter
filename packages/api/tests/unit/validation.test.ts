/**
 * Unit tests for Zod validation schemas.
 */

import {
  loginSchema,
  registerSchema,
  createProductSchema,
  updateProductSchema,
  createOrderSchema,
  updateOrderStatusSchema,
  idParamSchema,
  paginationSchema,
} from '../../src/middleware/validation.js';

describe('loginSchema', () => {
  it('accepts valid credentials', () => {
    const result = loginSchema.safeParse({ email: 'a@b.com', password: 'secret' });
    expect(result.success).toBe(true);
  });

  it('rejects invalid email', () => {
    const result = loginSchema.safeParse({ email: 'not-email', password: 'x' });
    expect(result.success).toBe(false);
  });

  it('rejects empty password', () => {
    const result = loginSchema.safeParse({ email: 'a@b.com', password: '' });
    expect(result.success).toBe(false);
  });
});

describe('registerSchema', () => {
  it('accepts valid registration', () => {
    const result = registerSchema.safeParse({
      email: 'a@b.com',
      password: 'longpassword',
      name: 'Test User',
    });
    expect(result.success).toBe(true);
  });

  it('rejects short password', () => {
    const result = registerSchema.safeParse({
      email: 'a@b.com',
      password: 'short',
      name: 'Test',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing name', () => {
    const result = registerSchema.safeParse({
      email: 'a@b.com',
      password: 'longpassword',
    });
    expect(result.success).toBe(false);
  });

  it('trims name whitespace', () => {
    const result = registerSchema.safeParse({
      email: 'a@b.com',
      password: 'longpassword',
      name: '  Test  ',
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.name).toBe('Test');
  });
});

describe('createProductSchema', () => {
  it('accepts valid product', () => {
    const result = createProductSchema.safeParse({
      name: 'Widget',
      description: 'A widget',
      price: 9.99,
      stock: 10,
    });
    expect(result.success).toBe(true);
  });

  it('rejects negative price', () => {
    const result = createProductSchema.safeParse({
      name: 'Widget',
      price: -5,
      stock: 10,
    });
    expect(result.success).toBe(false);
  });

  it('rejects negative stock', () => {
    const result = createProductSchema.safeParse({
      name: 'Widget',
      price: 5,
      stock: -1,
    });
    expect(result.success).toBe(false);
  });

  it('defaults description to empty string', () => {
    const result = createProductSchema.safeParse({
      name: 'Widget',
      price: 5,
      stock: 10,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.description).toBe('');
  });
});

describe('updateProductSchema', () => {
  it('accepts partial update', () => {
    const result = updateProductSchema.safeParse({ name: 'New Name' });
    expect(result.success).toBe(true);
  });

  it('accepts empty object (all optional)', () => {
    const result = updateProductSchema.safeParse({});
    expect(result.success).toBe(true);
  });
});

describe('createOrderSchema', () => {
  it('accepts valid order', () => {
    const result = createOrderSchema.safeParse({
      items: [{ product_id: 1, quantity: 2 }],
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty items', () => {
    const result = createOrderSchema.safeParse({ items: [] });
    expect(result.success).toBe(false);
  });

  it('rejects quantity of 0', () => {
    const result = createOrderSchema.safeParse({
      items: [{ product_id: 1, quantity: 0 }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects quantity over 100', () => {
    const result = createOrderSchema.safeParse({
      items: [{ product_id: 1, quantity: 101 }],
    });
    expect(result.success).toBe(false);
  });
});

describe('updateOrderStatusSchema', () => {
  it('accepts valid status', () => {
    expect(updateOrderStatusSchema.safeParse({ status: 'shipped' }).success).toBe(true);
  });

  it('rejects invalid status', () => {
    expect(updateOrderStatusSchema.safeParse({ status: 'invalid' }).success).toBe(false);
  });
});

describe('idParamSchema', () => {
  it('accepts numeric string', () => {
    expect(idParamSchema.safeParse({ id: '123' }).success).toBe(true);
  });

  it('rejects non-numeric', () => {
    expect(idParamSchema.safeParse({ id: 'abc' }).success).toBe(false);
  });
});

describe('paginationSchema', () => {
  it('applies defaults', () => {
    const result = paginationSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.limit).toBe(20);
    }
  });

  it('coerces string numbers', () => {
    const result = paginationSchema.safeParse({ page: '3', limit: '50' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(3);
      expect(result.data.limit).toBe(50);
    }
  });

  it('rejects limit over 100', () => {
    expect(paginationSchema.safeParse({ limit: '200' }).success).toBe(false);
  });
});
