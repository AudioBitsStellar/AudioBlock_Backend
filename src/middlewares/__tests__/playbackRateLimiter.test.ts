import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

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
    return { totalHits, resetTime: new Date(Date.now() + 30_000) };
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

import { playbackRateLimiter } from '../playbackRateLimiter';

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

function buildApp(userId?: string) {
  const app = express();
  const setUser = (req: Request, _res: Response, next: NextFunction) => {
    if (userId) (req as Request & { user?: { id: string } }).user = { id: userId };
    next();
  };
  const ok = (_req: Request, res: Response) => {
    res.status(200).json({ success: true });
  };
  app.post('/songs/:id/play', setUser, playbackRateLimiter, ok);
  app.post('/play', setUser, playbackRateLimiter, ok);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ success: false, message: err.message, viaNext: true });
  });
  return app;
}

describe('playbackRateLimiter', () => {
  beforeEach(() => {
    hits.clear();
    mockIncrement.mockClear();
    mockRedisCall.mockReset();
  });

  it('allows the first playback for a user and song', async () => {
    const res = await request(buildApp('user-1')).post('/songs/song-1/play');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(res.headers['ratelimit-limit']).toBe('1');
  });

  it('keys the limit by song id and authenticated user id', async () => {
    await request(buildApp('user-1')).post('/songs/song-1/play');

    expect(mockIncrement).toHaveBeenCalledWith('playback:rl:song-1:user-1');
  });

  it('rejects a repeat playback within the window with 429 and Retry-After', async () => {
    const app = buildApp('user-1');
    await request(app).post('/songs/song-1/play');

    const res = await request(app).post('/songs/song-1/play');

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
    expect(res.body).toEqual({
      success: false,
      message: 'Playback recorded recently. Please wait before recording again.',
      type: 'RATE_LIMITED',
      details: { retryAfter: 30 },
    });
  });

  it('limits each song independently for the same user', async () => {
    const app = buildApp('user-1');
    await request(app).post('/songs/song-1/play');

    const res = await request(app).post('/songs/song-2/play');

    expect(res.status).toBe(200);
  });

  it('limits each user independently for the same song', async () => {
    await request(buildApp('user-1')).post('/songs/song-1/play');

    const res = await request(buildApp('user-2')).post('/songs/song-1/play');

    expect(res.status).toBe(200);
  });

  it('falls back to the client IP for anonymous requests', async () => {
    await request(buildApp()).post('/songs/song-1/play');

    const key = mockIncrement.mock.calls[0][0] as string;
    expect(key).toMatch(/^playback:rl:song-1:/);
    expect(key).not.toMatch(/undefined$/);
  });

  it("uses 'unknown' as the song segment when the route has no :id param", async () => {
    await request(buildApp('user-1')).post('/play');

    expect(mockIncrement).toHaveBeenCalledWith('playback:rl:unknown:user-1');
  });

  it('forwards store errors to next(err) instead of silently allowing the request', async () => {
    mockIncrement.mockRejectedValueOnce(new Error('Redis connection refused'));

    const res = await request(buildApp('user-1')).post('/songs/song-1/play');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      message: 'Redis connection refused',
      viaNext: true,
    });
  });

  it('configures the Redis store with its prefix and proxies commands to the shared client', async () => {
    const store = instances[0];
    mockRedisCall.mockResolvedValue('OK');

    await expect(store.options.sendCommand('SCRIPT', 'LOAD', 'return 1')).resolves.toBe('OK');

    expect(store.options.prefix).toBe('playback:rl:');
    expect(mockRedisCall).toHaveBeenCalledWith('SCRIPT', 'LOAD', 'return 1');
  });
});
