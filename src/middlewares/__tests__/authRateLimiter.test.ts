const mockExec = jest.fn();
const mockPipeline = {
  zremrangebyscore: jest.fn(),
  zadd: jest.fn(),
  zcard: jest.fn(),
  expire: jest.fn(),
  exec: mockExec,
};

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { pipeline: jest.fn(() => mockPipeline) },
}));

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

import { createMockRequest, createMockResponse } from '../../../tests/helpers';
import {
  authRateLimiter,
  nonceRateLimiter,
  passwordResetRateLimiter,
  emailVerificationRateLimiter,
  resendVerificationRateLimiter,
  twoFactorRateLimiter,
  accountLifecycleRateLimiter,
} from '../authRateLimiter';

type Limiter = typeof authRateLimiter;

const redisCount = (count: unknown) => [null, null, [null, count], null];

async function run(limiter: Limiter, reqOverrides: Record<string, unknown> = {}) {
  const req = createMockRequest(reqOverrides as any);
  req.ip = '1.2.3.4';
  const res: any = createMockResponse();
  const next = jest.fn();
  await limiter(req, res, next);
  return { res, next };
}

const keyUsed = () => mockPipeline.zadd.mock.calls[0][0] as string;

describe('authRateLimiter module', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockExec.mockResolvedValue(redisCount(1));
  });

  describe.each([
    ['authRateLimiter', authRateLimiter, 5, 60],
    ['nonceRateLimiter', nonceRateLimiter, 10, 900],
    ['passwordResetRateLimiter', passwordResetRateLimiter, 3, 3600],
    ['emailVerificationRateLimiter', emailVerificationRateLimiter, 20, 900],
    ['resendVerificationRateLimiter', resendVerificationRateLimiter, 3, 3600],
    ['twoFactorRateLimiter', twoFactorRateLimiter, 5, 60],
    ['accountLifecycleRateLimiter', accountLifecycleRateLimiter, 5, 3600],
  ] as Array<[string, Limiter, number, number]>)('%s', (_name, limiter, max, windowSec) => {
    it('passes a request under the limit through with next() and rate-limit headers', async () => {
      const { res, next } = await run(limiter, { body: { email: 'a@example.com' }, userId: 'u1' });

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
      expect(res.status).not.toHaveBeenCalled();
      expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', max);
      expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', max - 1);
    });

    it('allows the request that lands exactly on the limit', async () => {
      mockExec.mockResolvedValue(redisCount(max));

      const { next } = await run(limiter, { body: { email: 'a@example.com' }, userId: 'u1' });

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects with 429, Retry-After and RATE_LIMITED once over the limit', async () => {
      mockExec.mockResolvedValue(redisCount(max + 1));

      const { res, next } = await run(limiter, { body: { email: 'a@example.com' }, userId: 'u1' });

      expect(next).not.toHaveBeenCalled();
      expect(res.setHeader).toHaveBeenCalledWith('Retry-After', String(windowSec));
      expect(res.status).toHaveBeenCalledWith(429);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          type: 'RATE_LIMITED',
          details: { retryAfter: windowSec },
        }),
      );
    });
  });

  describe.each([
    ['authRateLimiter', authRateLimiter, 60],
    ['nonceRateLimiter', nonceRateLimiter, 900],
    ['passwordResetRateLimiter', passwordResetRateLimiter, 3600],
    ['emailVerificationRateLimiter', emailVerificationRateLimiter, 900],
    ['resendVerificationRateLimiter', resendVerificationRateLimiter, 3600],
  ] as Array<[string, Limiter, number]>)(
    '%s when Redis is unavailable',
    (_name, limiter, windowSec) => {
      const body = { email: 'a@example.com' };

      it('fails closed with 503 and a capped Retry-After (never calls next)', async () => {
        mockExec.mockRejectedValue(new Error('Redis connection refused'));

        const { res, next } = await run(limiter, { body });

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(503);
        expect(res.setHeader).toHaveBeenCalledWith('Retry-After', String(Math.min(windowSec, 30)));
      });

      it('treats a malformed Redis response as unavailable and fails closed', async () => {
        mockExec.mockResolvedValue(redisCount('not-a-number'));

        const { res, next } = await run(limiter, { body });

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(503);
      });
    },
  );

  describe.each([
    ['twoFactorRateLimiter', twoFactorRateLimiter],
    ['accountLifecycleRateLimiter', accountLifecycleRateLimiter],
  ] as Array<[string, Limiter]>)('%s when Redis is unavailable', (_name, limiter) => {
    it('fails open (next() with no error), as it uses the default failure mode', async () => {
      mockExec.mockRejectedValue(new Error('Redis connection refused'));

      const { res, next } = await run(limiter, { userId: 'u1' });

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe('key generation', () => {
    it.each([
      ['authRateLimiter', authRateLimiter, 'auth:rl'],
      ['nonceRateLimiter', nonceRateLimiter, 'nonce:rl'],
      ['passwordResetRateLimiter', passwordResetRateLimiter, 'pwreset:rl'],
    ] as Array<[string, Limiter, string]>)(
      '%s keys on IP plus body email',
      async (_n, limiter, prefix) => {
        await run(limiter, { body: { email: 'a@example.com' } });

        expect(keyUsed()).toBe(`${prefix}:1.2.3.4:a@example.com`);
      },
    );

    it('falls back to the :email route param when the body has none', async () => {
      await run(authRateLimiter, { params: { email: 'param@example.com' } });

      expect(keyUsed()).toBe('auth:rl:1.2.3.4:param@example.com');
    });

    it('uses the first element when the :email param is an array', async () => {
      await run(authRateLimiter, {
        params: { email: ['first@example.com', 'second@example.com'] },
      });

      expect(keyUsed()).toBe('auth:rl:1.2.3.4:first@example.com');
    });

    it("uses 'unknown' when neither body nor params carry an email", async () => {
      await run(authRateLimiter, { body: {} });

      expect(keyUsed()).toBe('auth:rl:1.2.3.4:unknown');
    });

    it('handles a request with no body at all without throwing', async () => {
      await expect(run(nonceRateLimiter)).resolves.toBeDefined();
      expect(keyUsed()).toBe('nonce:rl:1.2.3.4:unknown');
    });

    it('keys emailVerificationRateLimiter on IP only', async () => {
      await run(emailVerificationRateLimiter, { body: { email: 'a@example.com' } });

      expect(keyUsed()).toBe('emailverify:rl:1.2.3.4');
    });

    it('keys resendVerificationRateLimiter on the normalised email only (not the IP)', async () => {
      await run(resendVerificationRateLimiter, { body: { email: '  Victim@Example.COM ' } });

      expect(keyUsed()).toBe('resendverify:rl:victim@example.com');
    });

    it.each([
      ['missing email', {}],
      ['non-string email', { email: { $ne: null } }],
      ['blank email', { email: '   ' }],
    ])('resendVerificationRateLimiter buckets a %s under "unknown"', async (_l, body) => {
      await run(resendVerificationRateLimiter, { body });

      expect(keyUsed()).toBe('resendverify:rl:unknown');
    });

    it.each([
      ['twoFactorRateLimiter', twoFactorRateLimiter, '2fa:rl'],
      ['accountLifecycleRateLimiter', accountLifecycleRateLimiter, 'account:rl'],
    ] as Array<[string, Limiter, string]>)(
      '%s keys on the authenticated user id',
      async (_n, limiter, prefix) => {
        await run(limiter, { userId: 'user-42' });

        expect(keyUsed()).toBe(`${prefix}:user-42`);
      },
    );

    it.each([
      ['twoFactorRateLimiter', twoFactorRateLimiter, '2fa:rl'],
      ['accountLifecycleRateLimiter', accountLifecycleRateLimiter, 'account:rl'],
    ] as Array<[string, Limiter, string]>)(
      "%s uses 'unknown' when no user is attached",
      async (_n, limiter, prefix) => {
        await run(limiter);

        expect(keyUsed()).toBe(`${prefix}:unknown`);
      },
    );
  });

  describe('AUTH_RATE_LIMIT_MEMORY_FALLBACK=true', () => {
    const original = process.env.AUTH_RATE_LIMIT_MEMORY_FALLBACK;

    afterEach(() => {
      if (original === undefined) delete process.env.AUTH_RATE_LIMIT_MEMORY_FALLBACK;
      else process.env.AUTH_RATE_LIMIT_MEMORY_FALLBACK = original;
    });

    it('enforces per-instance limits instead of returning 503 when Redis is down', async () => {
      process.env.AUTH_RATE_LIMIT_MEMORY_FALLBACK = 'true';
      mockExec.mockRejectedValue(new Error('Redis connection refused'));
      let limiter!: Limiter;
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        limiter = require('../authRateLimiter').authRateLimiter;
      });

      const results = [];
      for (let i = 0; i < 6; i++) {
        results.push(await run(limiter, { body: { email: 'a@example.com' } }));
      }

      expect(results.slice(0, 5).every((r) => r.next.mock.calls.length === 1)).toBe(true);
      expect(results[5].next).not.toHaveBeenCalled();
      expect(results[5].res.status).toHaveBeenCalledWith(429);
    });
  });
});
