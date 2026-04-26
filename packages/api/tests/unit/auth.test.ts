/**
 * Unit tests for auth middleware.
 */

import jwt from 'jsonwebtoken';
import { authenticate, generateToken } from '../../src/middleware/auth.js';

const JWT_SECRET = process.env.JWT_SECRET || 'inventrix-secret-key-change-in-production';

function mockReqResNext(headers: Record<string, string> = {}) {
  const req: any = { headers };
  const res: any = {
    statusCode: 0,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
  };
  const next = jest.fn();
  return { req, res, next };
}

describe('authenticate middleware', () => {
  it('attaches user for valid token', () => {
    const token = jwt.sign({ id: 1, email: 'a@b.com', role: 'admin' }, JWT_SECRET);
    const { req, res, next } = mockReqResNext({ authorization: `Bearer ${token}` });

    authenticate(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toMatchObject({ id: 1, email: 'a@b.com', role: 'admin' });
  });

  it('returns 401 when no header', () => {
    const { req, res, next } = mockReqResNext();

    authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 for non-Bearer scheme', () => {
    const { req, res, next } = mockReqResNext({ authorization: 'Basic abc' });

    authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
  });

  it('returns 401 for expired token', () => {
    const token = jwt.sign({ id: 1, email: 'a@b.com', role: 'admin' }, JWT_SECRET, {
      expiresIn: '-1s',
    });
    const { req, res, next } = mockReqResNext({ authorization: `Bearer ${token}` });

    authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.error).toContain('Invalid or expired');
  });

  it('returns 401 for wrong secret', () => {
    const token = jwt.sign({ id: 1 }, 'wrong-secret');
    const { req, res, next } = mockReqResNext({ authorization: `Bearer ${token}` });

    authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
  });
});

describe('generateToken', () => {
  it('produces a verifiable JWT', () => {
    const token = generateToken({ id: 42, email: 'x@y.com', role: 'customer' });
    const decoded = jwt.verify(token, JWT_SECRET) as any;

    expect(decoded.id).toBe(42);
    expect(decoded.email).toBe('x@y.com');
    expect(decoded.role).toBe('customer');
    expect(decoded.exp).toBeDefined();
  });
});
