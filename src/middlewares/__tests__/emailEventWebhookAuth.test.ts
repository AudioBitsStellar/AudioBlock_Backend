import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { requireEmailEventSecret } from '../emailEventWebhookAuth';

const SECRET = 'email-events-secret-123';

function buildApp() {
  const app = express();
  app.post('/api/email-events/:secret', requireEmailEventSecret, (_req, res) => {
    res.status(200).json({ success: true });
  });
  return app;
}

function makeRes() {
  const res = {} as { status: jest.Mock; json: jest.Mock };
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const NOT_FOUND = { success: false, message: 'Not found', type: 'NOT_FOUND' };

describe('requireEmailEventSecret', () => {
  const original = process.env.EMAIL_EVENTS_WEBHOOK_SECRET;

  beforeEach(() => {
    process.env.EMAIL_EVENTS_WEBHOOK_SECRET = SECRET;
  });

  afterAll(() => {
    if (original === undefined) delete process.env.EMAIL_EVENTS_WEBHOOK_SECRET;
    else process.env.EMAIL_EVENTS_WEBHOOK_SECRET = original;
  });

  it('passes through to the handler when the secret matches', async () => {
    const res = await request(buildApp()).post(`/api/email-events/${SECRET}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
  });

  it('returns 404 for a wrong secret of the same length', async () => {
    const wrong = SECRET.replace(/.$/, 'X');

    const res = await request(buildApp()).post(`/api/email-events/${wrong}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });

  it('returns 404 for a secret of a different length without throwing', async () => {
    const res = await request(buildApp()).post(`/api/email-events/${SECRET}-extra`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });

  it('returns 404 for a prefix of the configured secret', async () => {
    const res = await request(buildApp()).post(`/api/email-events/${SECRET.slice(0, 5)}`);

    expect(res.status).toBe(404);
  });

  it('fails closed with 404 when EMAIL_EVENTS_WEBHOOK_SECRET is unset', async () => {
    delete process.env.EMAIL_EVENTS_WEBHOOK_SECRET;

    const res = await request(buildApp()).post(`/api/email-events/${SECRET}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });

  it('fails closed when the configured secret is an empty string', async () => {
    process.env.EMAIL_EVENTS_WEBHOOK_SECRET = '';
    const res = makeRes();
    const next = jest.fn() as jest.MockedFunction<NextFunction>;

    requireEmailEventSecret(
      { params: { secret: '' } } as unknown as Request,
      res as unknown as Response,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(NOT_FOUND);
  });

  it('treats a missing or non-string secret param as wrong', () => {
    for (const params of [{}, { secret: ['a', 'b'] }, { secret: 42 }]) {
      const res = makeRes();
      const next = jest.fn() as jest.MockedFunction<NextFunction>;

      requireEmailEventSecret({ params } as unknown as Request, res as unknown as Response, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
    }
  });

  it('calls next() with no error argument on success', () => {
    const res = makeRes();
    const next = jest.fn() as jest.MockedFunction<NextFunction>;

    requireEmailEventSecret(
      { params: { secret: SECRET } } as unknown as Request,
      res as unknown as Response,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });
});
