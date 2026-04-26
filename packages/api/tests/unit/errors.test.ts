/**
 * Unit tests for error handling middleware.
 */

import {
  AppError,
  NotFoundError,
  ValidationError,
  ConflictError,
  errorHandler,
  notFoundHandler,
} from '../../src/middleware/errors.js';

function mockRes() {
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
  return res;
}

describe('Custom error classes', () => {
  it('AppError has correct defaults', () => {
    const err = new AppError('fail', 422);
    expect(err.statusCode).toBe(422);
    expect(err.message).toBe('fail');
  });

  it('NotFoundError defaults to 404', () => {
    expect(new NotFoundError().statusCode).toBe(404);
  });

  it('ValidationError defaults to 400', () => {
    expect(new ValidationError().statusCode).toBe(400);
  });

  it('ConflictError defaults to 409', () => {
    expect(new ConflictError().statusCode).toBe(409);
  });
});

describe('errorHandler', () => {
  it('returns AppError status and message', () => {
    const res = mockRes();
    errorHandler(new NotFoundError('gone'), {} as any, res, jest.fn());
    expect(res.statusCode).toBe(404);
    expect(res.body.error).toBe('gone');
  });

  it('returns 500 for unknown errors without leaking details', () => {
    const res = mockRes();
    const spy = jest.spyOn(console, 'error').mockImplementation();

    errorHandler(new Error('secret db info'), {} as any, res, jest.fn());

    expect(res.statusCode).toBe(500);
    expect(res.body.error).toBe('Internal server error');
    expect(res.body.error).not.toContain('secret');
    spy.mockRestore();
  });
});

describe('notFoundHandler', () => {
  it('returns 404', () => {
    const res = mockRes();
    notFoundHandler({} as any, res);
    expect(res.statusCode).toBe(404);
    expect(res.body.error).toBe('Route not found');
  });
});
