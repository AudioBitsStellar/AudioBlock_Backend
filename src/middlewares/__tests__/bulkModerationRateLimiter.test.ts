import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../config/redis', () => {
  const call = jest.fn();
  return { __esModule: true, default: { call }, __mocks: { call } };
});

// In-memory stand-in for rate-limit-redis so no Redis connection is opened.
jest.mock('rate-limit-redis', () => {
  const hits = new Map<string, number>();
  const instances: Array<{ options: Record<string, unknown> }> = [];
  const increment = jest.fn(async (key: string) => {
    const totalHits = (hits.get(key) ?? 0) + 1;
    hits.set(key, totalHits);
    return { totalHits, resetTime: new Date(Date.now() + 60_000) };
  });

  class RedisStore {
    options: Record<string, unknown>;
    prefix: string;
    increment = increment;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      this.prefix = options.prefix as string;
      instances.push(this);
    }
    init() {}
    async decrement(key: string) {
      hits.set(key, Math.max((hits.get(key) ?? 1) - 1, 0));
    }
    async resetKey(key: string) {
      hits.delete(key);
    }
  }

  return { RedisStore, __mocks: { hits, instances, increment } };
});

const { call: mockRedisCall } = jest.requireMock('../../config/redis').__mocks;
const {
  hits,
  instances,
  increment: mockIncrement,
} = jest.requireMock('rate-limit-redis').__mocks as {
  hits: Map<string, number>;
  instances: Array<{ options: { prefix: string; sendCommand: (...args: string[]) => unknown } }>;
  increment: jest.Mock;
};

type Limiter = express.RequestHandler;

const ENV_KEYS = [
  'NODE_ENV',
  'CI',
  'BULK_MODERATION_RATE_LIMIT_ENABLED',
  'BULK_MODERATION_RATE_LIMIT_MAX',
  'BULK_MODERATION_RATE_LIMIT_WINDOW_MS',
] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

/** The limiter reads env at import time, so load a fresh copy per configuration. */
function loadLimiter(env: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}): Limiter {
  process.env.NODE_ENV = 'production';
  delete process.env.CI;
  delete process.env.BULK_MODERATION_RATE_LIMIT_ENABLED;
  delete process.env.BULK_MODERATION_RATE_LIMIT_MAX;
  delete process.env.BULK_MODERATION_RATE_LIMIT_WINDOW_MS;
  Object.assign(process.env, env);

  let limiter!: Limiter;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    limiter = require('../bulkModerationRateLimiter').bulkModerationRateLimiter;
  });
  return limiter;
}

function buildApp(limiter: Limiter, userId?: string) {
  const app = express();
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (userId) (req as Request & { user?: { id: string } }).user = { id: userId };
    next();
  });
  app.post('/bulk', limiter, (_req, res) => {
    res.status(200).json({ success: true });
  });
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ success: false, message: err.message, viaNext: true });
  });
  return app;
}

describe('bulkModerationRateLimiter', () => {
  beforeEach(() => {
    hits.clear();
    instances.length = 0;
    mockIncrement.mockClear();
    mockRedisCall.mockReset();
  });

  afterAll(() => {
    for (const k of ENV_KEYS) {
      if (originalEnv[k] === undefined) delete process.env[k];
      else process.env[k] = originalEnv[k];
    }
  });

  it('allows requests under the limit', async () => {
    const res = await request(buildApp(loadLimiter(), 'admin-1')).post('/bulk');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(res.headers['ratelimit-limit']).toBe('5');
  });

  it('rejects the request past the limit with 429, Retry-After and a descriptive body', async () => {
    const app = buildApp(loadLimiter(), 'admin-1');
    for (let i = 0; i < 5; i++) {
      expect((await request(app).post('/bulk')).status).toBe(200);
    }

    const res = await request(app).post('/bulk');

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('60');
    expect(res.body).toEqual({
      success: false,
      message: 'Too many bulk moderation requests. Limit is 5 per 60s.',
      retryAfter: 60,
    });
  });

  it('keys the limit by the authenticated admin id', async () => {
    await request(buildApp(loadLimiter(), 'admin-1')).post('/bulk');

    expect(mockIncrement).toHaveBeenCalledWith('moderate:bulk:rl:admin-1');
  });

  it('does not share a budget between different admins', async () => {
    const limiter = loadLimiter({ BULK_MODERATION_RATE_LIMIT_MAX: '1' });
    await request(buildApp(limiter, 'admin-1')).post('/bulk');

    const other = await request(buildApp(limiter, 'admin-2')).post('/bulk');
    const same = await request(buildApp(limiter, 'admin-1')).post('/bulk');

    expect(other.status).toBe(200);
    expect(same.status).toBe(429);
  });

  it('falls back to the client IP when there is no authenticated user', async () => {
    await request(buildApp(loadLimiter())).post('/bulk');

    const key = mockIncrement.mock.calls[0][0] as string;
    expect(key).toMatch(/^moderate:bulk:rl:.+/);
    expect(key).not.toMatch(/undefined/);
  });

  it('honours BULK_MODERATION_RATE_LIMIT_MAX and _WINDOW_MS overrides', async () => {
    const limiter = loadLimiter({
      BULK_MODERATION_RATE_LIMIT_MAX: '1',
      BULK_MODERATION_RATE_LIMIT_WINDOW_MS: '120000',
    });
    const app = buildApp(limiter, 'admin-1');
    await request(app).post('/bulk');

    const res = await request(app).post('/bulk');

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('120');
    expect(res.body.message).toBe('Too many bulk moderation requests. Limit is 1 per 120s.');
  });

  describe('bypass paths', () => {
    it.each([
      ['NODE_ENV=test', { NODE_ENV: 'test' }],
      ['CI=true', { CI: 'true' }],
      ['BULK_MODERATION_RATE_LIMIT_ENABLED=false', { BULK_MODERATION_RATE_LIMIT_ENABLED: 'false' }],
    ])('skips limiting entirely when %s', async (_label, env) => {
      const limiter = loadLimiter({ BULK_MODERATION_RATE_LIMIT_MAX: '1', ...env });
      const app = buildApp(limiter, 'admin-1');

      const statuses = [];
      for (let i = 0; i < 3; i++) statuses.push((await request(app).post('/bulk')).status);

      expect(statuses).toEqual([200, 200, 200]);
      expect(mockIncrement).not.toHaveBeenCalled();
    });

    it('stays enabled when BULK_MODERATION_RATE_LIMIT_ENABLED is any value other than "false"', async () => {
      const limiter = loadLimiter({
        BULK_MODERATION_RATE_LIMIT_ENABLED: 'true',
        BULK_MODERATION_RATE_LIMIT_MAX: '1',
      });
      const app = buildApp(limiter, 'admin-1');
      await request(app).post('/bulk');

      expect((await request(app).post('/bulk')).status).toBe(429);
    });
  });

  it('forwards store errors to next(err) instead of silently allowing the request', async () => {
    const limiter = loadLimiter();
    mockIncrement.mockRejectedValueOnce(new Error('Redis connection refused'));

    const res = await request(buildApp(limiter, 'admin-1')).post('/bulk');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      message: 'Redis connection refused',
      viaNext: true,
    });
  });

  it('configures the Redis store with its prefix and proxies commands to the shared client', async () => {
    loadLimiter();
    const store = instances[0];
    mockRedisCall.mockResolvedValue('OK');

    await expect(store.options.sendCommand('SCRIPT', 'LOAD', 'return 1')).resolves.toBe('OK');

    expect(store.options.prefix).toBe('moderate:bulk:rl:');
    expect(mockRedisCall).toHaveBeenCalledWith('SCRIPT', 'LOAD', 'return 1');
  });
});
