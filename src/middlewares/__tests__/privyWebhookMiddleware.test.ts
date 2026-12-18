import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

jest.mock('../../config/redis', () => {
  const set = jest.fn();
  const del = jest.fn();
  return {
    __esModule: true,
    default: { set, del },
    __mocks: { set, del },
  };
});

import {
  deduplicatePrivyWebhook,
  verifyPrivyWebhook,
  verifyPrivyWebhookSignature,
} from '../privyWebhookMiddleware';

const { set: mockRedisSet, del: mockRedisDel } = jest.requireMock('../../config/redis').__mocks;

const SECRET = 'test-webhook-secret';

interface MockRes {
  statusCode: number;
  status: jest.Mock;
  json: jest.Mock;
}

function makeRes(): MockRes {
  const res = { statusCode: 200 } as MockRes;
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function makeReq(headers: Record<string, unknown> = {}, rawBody?: Buffer): Request {
  return {
    headers,
    rawBody,
    method: 'POST',
    originalUrl: '/api/webhooks/privy',
  } as unknown as Request;
}

function sign(body: string, timestamp = Math.floor(Date.now() / 1000), secret = SECRET): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${body}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

function runVerify(req: Request) {
  const res = makeRes();
  const next = jest.fn() as jest.MockedFunction<NextFunction>;
  verifyPrivyWebhookSignature(req, res as unknown as Response, next);
  return { res, next };
}

describe('verifyPrivyWebhookSignature', () => {
  const env = {
    webhook: process.env.PRIVY_WEBHOOK_SECRET,
    app: process.env.PRIVY_APP_SECRET,
  };
  const body = JSON.stringify({ type: 'user.created', user: { id: 'did:privy:1' } });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PRIVY_WEBHOOK_SECRET = SECRET;
    delete process.env.PRIVY_APP_SECRET;
  });

  afterAll(() => {
    if (env.webhook === undefined) delete process.env.PRIVY_WEBHOOK_SECRET;
    else process.env.PRIVY_WEBHOOK_SECRET = env.webhook;
    if (env.app === undefined) delete process.env.PRIVY_APP_SECRET;
    else process.env.PRIVY_APP_SECRET = env.app;
  });

  it('calls next() with no error for a valid signature', () => {
    const { res, next } = runVerify(makeReq({ 'privy-signature': sign(body) }, Buffer.from(body)));

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('falls back to PRIVY_APP_SECRET when PRIVY_WEBHOOK_SECRET is unset', () => {
    delete process.env.PRIVY_WEBHOOK_SECRET;
    process.env.PRIVY_APP_SECRET = 'app-secret';

    const { next } = runVerify(
      makeReq({ 'privy-signature': sign(body, undefined, 'app-secret') }, Buffer.from(body)),
    );

    expect(next).toHaveBeenCalledWith();
  });

  it('is exported under the verifyPrivyWebhook alias', () => {
    expect(verifyPrivyWebhook).toBe(verifyPrivyWebhookSignature);
  });

  it('responds 400 and does not call next when no secret is configured', () => {
    delete process.env.PRIVY_WEBHOOK_SECRET;

    const { res, next } = runVerify(makeReq({ 'privy-signature': sign(body) }, Buffer.from(body)));

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'Privy webhooks not configured' }),
    );
  });

  it('responds 401 when the signature header is missing', () => {
    const { res, next } = runVerify(makeReq({}, Buffer.from(body)));

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Missing webhook signature' }),
    );
  });

  it('treats a non-string (array) signature header as missing', () => {
    const { res, next } = runVerify(
      makeReq({ 'privy-signature': [sign(body), sign(body)] }, Buffer.from(body)),
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Missing webhook signature' }),
    );
  });

  it('responds 401 when the raw body was not captured', () => {
    const { res, next } = runVerify(makeReq({ 'privy-signature': sign(body) }));

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Unable to verify webhook signature' }),
    );
  });

  it('responds 401 when the body was tampered with after signing', () => {
    const { res, next } = runVerify(
      makeReq({ 'privy-signature': sign(body) }, Buffer.from(`${body} `)),
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invalid webhook signature' }),
    );
  });

  it('responds 401 for a signature made with a different secret', () => {
    const { res, next } = runVerify(
      makeReq({ 'privy-signature': sign(body, undefined, 'wrong-secret') }, Buffer.from(body)),
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('responds 401 for a stale timestamp (replay protection)', () => {
    const stale = Math.floor(Date.now() / 1000) - 10 * 60;

    const { res, next } = runVerify(
      makeReq({ 'privy-signature': sign(body, stale) }, Buffer.from(body)),
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it.each([['garbage'], ['t=,v1='], ['v1=abc'], ['t=notanumber,v1=abc']])(
    'responds 401 for a malformed signature header %p',
    (header) => {
      const { res, next } = runVerify(makeReq({ 'privy-signature': header }, Buffer.from(body)));

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Invalid webhook signature' }),
      );
    },
  );
});

describe('deduplicatePrivyWebhook', () => {
  async function runDedup(headers: Record<string, unknown>) {
    const req = makeReq(headers);
    const res = makeRes();
    const next = jest.fn() as jest.MockedFunction<NextFunction>;
    await deduplicatePrivyWebhook(req, res as unknown as Response, next);
    return { res, next };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockRedisSet.mockResolvedValue('OK');
    mockRedisDel.mockResolvedValue(1);
  });

  it('passes through without touching Redis when there is no svix-id header', async () => {
    const { next } = await runDedup({});

    expect(next).toHaveBeenCalledWith();
    expect(mockRedisSet).not.toHaveBeenCalled();
  });

  it('passes through when svix-id is not a string', async () => {
    const { next } = await runDedup({ 'svix-id': ['a', 'b'] });

    expect(next).toHaveBeenCalledWith();
    expect(mockRedisSet).not.toHaveBeenCalled();
  });

  it('reserves the webhook id atomically and calls next on first delivery', async () => {
    const { res, next } = await runDedup({ 'svix-id': 'msg_1' });

    expect(mockRedisSet).toHaveBeenCalledWith(
      'privy:webhook:processed:msg_1',
      'processing',
      'EX',
      24 * 60 * 60,
      'NX',
    );
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('short-circuits duplicate deliveries with 200 and does not call next', async () => {
    mockRedisSet.mockResolvedValue(null);

    const { res, next } = await runDedup({ 'svix-id': 'msg_1' });

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ success: true, received: true });
  });

  it('responds 502 and does not call next when Redis is unavailable', async () => {
    mockRedisSet.mockRejectedValue(new Error('ECONNREFUSED'));

    const { res, next } = await runDedup({ 'svix-id': 'msg_1' });

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'Webhook deduplication is unavailable' }),
    );
  });

  it('keeps the reservation when the downstream handler succeeds', async () => {
    const { res } = await runDedup({ 'svix-id': 'msg_ok' });

    res.status(200);
    res.json({ success: true });

    expect(mockRedisDel).not.toHaveBeenCalled();
  });

  it('releases the reservation when the downstream handler fails so Privy can retry', async () => {
    const { res } = await runDedup({ 'svix-id': 'msg_fail' });

    res.status(500);
    res.json({ success: false });

    expect(mockRedisDel).toHaveBeenCalledWith('privy:webhook:processed:msg_fail');
  });

  it('still sends the error response when releasing the reservation fails', async () => {
    mockRedisDel.mockRejectedValue(new Error('redis down'));
    const res = makeRes();
    const sent = res.json;
    const next = jest.fn();
    await deduplicatePrivyWebhook(
      makeReq({ 'svix-id': 'msg_fail' }),
      res as unknown as Response,
      next,
    );

    res.status(503);
    expect(() => res.json({ success: false })).not.toThrow();
    await Promise.resolve();

    expect(sent).toHaveBeenCalledWith({ success: false });
    expect(mockRedisDel).toHaveBeenCalledWith('privy:webhook:processed:msg_fail');
  });
});
