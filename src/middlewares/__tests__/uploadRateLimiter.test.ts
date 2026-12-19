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
import { uploadRateLimiter } from '../uploadRateLimiter';
import { uploadRateLimiter as sourceLimiter } from '../rateLimiter';

const redisCount = (count: unknown) => [null, null, [null, count], null];

function run(ip: string | undefined = '9.9.9.9') {
  const req = createMockRequest();
  req.ip = ip;
  const res: any = createMockResponse();
  const next = jest.fn();
  return uploadRateLimiter(req, res, next).then(() => ({ req, res, next }));
}

describe('uploadRateLimiter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('re-exports the upload limiter from rateLimiter', () => {
    expect(uploadRateLimiter).toBe(sourceLimiter);
  });

  it('passes the request through and sets rate-limit headers when under the limit', async () => {
    mockExec.mockResolvedValue(redisCount(1));

    const { res, next } = await run();

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', 10);
    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', 9);
  });

  it('keys the window on the client IP with the upload prefix', async () => {
    mockExec.mockResolvedValue(redisCount(1));

    await run('5.6.7.8');

    expect(mockPipeline.zremrangebyscore).toHaveBeenCalledWith(
      'upload:rl:5.6.7.8',
      0,
      expect.any(Number),
    );
    expect(mockPipeline.zadd).toHaveBeenCalledWith(
      'upload:rl:5.6.7.8',
      expect.any(Number),
      expect.any(String),
    );
    expect(mockPipeline.expire).toHaveBeenCalledWith('upload:rl:5.6.7.8', 3600);
  });

  it('allows the request that lands exactly on the limit', async () => {
    mockExec.mockResolvedValue(redisCount(10));

    const { res, next } = await run();

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', 0);
  });

  it('rejects with 429, Retry-After and a RATE_LIMITED body once over the limit', async () => {
    mockExec.mockResolvedValue(redisCount(11));

    const { res, next } = await run();

    expect(next).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '3600');
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        type: 'RATE_LIMITED',
        details: { retryAfter: 3600 },
      }),
    );
  });

  it('never reports negative remaining quota', async () => {
    mockExec.mockResolvedValue(redisCount(50));

    const { res } = await run();

    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', 0);
  });

  it('fails open (next() with no error) when Redis rejects', async () => {
    mockExec.mockRejectedValue(new Error('Redis connection refused'));

    const { res, next } = await run();

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  it.each([
    ['null pipeline result', null],
    ['non-numeric count', redisCount('abc')],
    ['missing count', redisCount(undefined)],
  ])('treats a malformed Redis response (%s) as unavailable and fails open', async (_l, value) => {
    mockExec.mockResolvedValue(value);

    const { res, next } = await run();

    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });
});
