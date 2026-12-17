import 'reflect-metadata';
import express from 'express';
import request from 'supertest';
import { AppError } from '../../errors/AppError';

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { set: jest.fn().mockResolvedValue('OK'), incr: jest.fn(), expire: jest.fn() },
}));

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../config/db', () => {
  const userRepo = { findOne: jest.fn(), save: jest.fn() };
  return {
    __esModule: true,
    default: { getRepository: jest.fn(() => userRepo) },
    __mocks: { userRepo },
  };
});

// Header-driven stand-in for the real guard: `x-test-user` authenticates the
// request. Mirrors the real middleware's 401 for a missing session.
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: jest.fn((req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) {
      return res
        .status(401)
        .json({ success: false, type: 'UNAUTHORIZED', message: 'Unauthorized' });
    }
    req.user = { id, role: 'listener' };
    next();
  }),
}));

jest.mock('../../middlewares/authRateLimiter', () => ({
  accountLifecycleRateLimiter: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../services/AccountDeletionService', () => {
  const mocks = {
    exportUserData: jest.fn(),
    requestDeletion: jest.fn(),
    cancelDeletion: jest.fn(),
    getStatus: jest.fn(),
  };
  return {
    AccountDeletionService: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

jest.mock('../../services/AccountMergeService', () => {
  const mocks = { detectDuplicates: jest.fn(), mergeAccounts: jest.fn() };
  return {
    AccountMergeService: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

import accountRoutes from '../accountRoutes';
import { requireAuth } from '../../middlewares/authMiddleware';
import { accountLifecycleRateLimiter } from '../../middlewares/authRateLimiter';

const { userRepo } = jest.requireMock('../../config/db').__mocks;
const deletionService = jest.requireMock('../../services/AccountDeletionService').__mocks;
const mergeService = jest.requireMock('../../services/AccountMergeService').__mocks;
const mockRateLimiter = accountLifecycleRateLimiter as jest.Mock;

const app = express();
app.use(express.json());
app.use('/api/account', accountRoutes);

const asUser = { 'x-test-user': 'user-1' };

const ROUTES = [
  ['get', '/api/account/data'],
  ['post', '/api/account/deletion-request'],
  ['delete', '/api/account/deletion-request'],
  ['get', '/api/account/deletion-status'],
  ['get', '/api/account/profile'],
  ['put', '/api/account/profile'],
  ['get', '/api/account/duplicates'],
  ['post', '/api/account/merge'],
] as const;

describe('accountRoutes (#1107)', () => {
  const user = {
    id: 'user-1',
    username: 'alice',
    email: 'alice@example.com',
    passwordHash: 'hash',
    twoFactorSecret: 'secret',
    twoFactorRecoveryCodeHashes: ['h1'],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    userRepo.findOne.mockResolvedValue({ ...user });
    userRepo.save.mockImplementation(async (u: unknown) => u);
  });

  describe('auth guard and rate limiter', () => {
    it.each(ROUTES)('%s %s rejects unauthenticated requests with 401', async (method, url) => {
      const res = await request(app)[method](url).send({});

      expect(res.status).toBe(401);
      expect(mockRateLimiter).not.toHaveBeenCalled();
      expect(Object.values(deletionService).every((fn: any) => fn.mock.calls.length === 0)).toBe(
        true,
      );
      expect(Object.values(mergeService).every((fn: any) => fn.mock.calls.length === 0)).toBe(true);
    });

    it('runs requireAuth before the rate limiter on every request', async () => {
      deletionService.getStatus.mockResolvedValue({ status: 'none' });

      await request(app).get('/api/account/deletion-status').set(asUser);

      expect(requireAuth).toHaveBeenCalledTimes(1);
      expect(mockRateLimiter).toHaveBeenCalledTimes(1);
      expect((requireAuth as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
        mockRateLimiter.mock.invocationCallOrder[0],
      );
      // The limiter keys on the authenticated user, so it must see req.user.
      expect(mockRateLimiter.mock.calls[0][0].user).toEqual(
        expect.objectContaining({ id: 'user-1' }),
      );
    });

    it('stops the request when the rate limiter rejects it', async () => {
      mockRateLimiter.mockImplementationOnce((_req: any, res: any) =>
        res.status(429).json({ success: false, type: 'RATE_LIMITED' }),
      );

      const res = await request(app)
        .post('/api/account/deletion-request')
        .set(asUser)
        .send({ confirm: true });

      expect(res.status).toBe(429);
      expect(deletionService.requestDeletion).not.toHaveBeenCalled();
    });

    it('exposes no per-user variant of the account routes', async () => {
      const res = await request(app).get('/api/account/other-user/data').set(asUser);

      expect(res.status).toBe(404);
      expect(deletionService.exportUserData).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/account/data', () => {
    it('exports data for the authenticated caller', async () => {
      deletionService.exportUserData.mockResolvedValue({ profile: { id: 'user-1' } });

      const res = await request(app).get('/api/account/data').set(asUser);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: { profile: { id: 'user-1' } } });
      expect(deletionService.exportUserData).toHaveBeenCalledWith('user-1');
    });
  });

  describe('POST /api/account/deletion-request', () => {
    it('schedules deletion when explicitly confirmed', async () => {
      deletionService.requestDeletion.mockResolvedValue({
        requestId: 'req-1',
        scheduledFor: '2027-01-17T00:00:00.000Z',
      });

      const res = await request(app)
        .post('/api/account/deletion-request')
        .set(asUser)
        .send({ confirm: true, reason: 'leaving' });

      expect(res.status).toBe(202);
      expect(res.body).toEqual(expect.objectContaining({ success: true, requestId: 'req-1' }));
      expect(deletionService.requestDeletion).toHaveBeenCalledWith('user-1', 'leaving');
    });

    it.each([
      ['confirm is missing', {}],
      ['confirm is false', { confirm: false }],
      ['reason exceeds 500 characters', { confirm: true, reason: 'x'.repeat(501) }],
    ])('rejects the request when %s', async (_label, body) => {
      const res = await request(app).post('/api/account/deletion-request').set(asUser).send(body);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(
        expect.objectContaining({ success: false, type: 'VALIDATION_FAILED' }),
      );
      expect(deletionService.requestDeletion).not.toHaveBeenCalled();
    });

    it('surfaces a conflict when a request is already pending', async () => {
      deletionService.requestDeletion.mockRejectedValue(AppError.conflict('Already scheduled'));

      const res = await request(app)
        .post('/api/account/deletion-request')
        .set(asUser)
        .send({ confirm: true });

      expect(res.status).toBe(409);
    });
  });

  describe('DELETE /api/account/deletion-request', () => {
    it('cancels the pending deletion', async () => {
      deletionService.cancelDeletion.mockResolvedValue(undefined);

      const res = await request(app).delete('/api/account/deletion-request').set(asUser);

      expect(res.status).toBe(200);
      expect(deletionService.cancelDeletion).toHaveBeenCalledWith('user-1');
    });

    it('returns 404 when nothing is pending', async () => {
      deletionService.cancelDeletion.mockRejectedValue(AppError.notFound('No pending request'));

      const res = await request(app).delete('/api/account/deletion-request').set(asUser);

      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/account/deletion-status', () => {
    it('returns the caller’s deletion status', async () => {
      deletionService.getStatus.mockResolvedValue({ status: 'pending' });

      const res = await request(app).get('/api/account/deletion-status').set(asUser);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, status: 'pending' });
      expect(deletionService.getStatus).toHaveBeenCalledWith('user-1');
    });
  });

  describe('GET /api/account/profile', () => {
    it('returns the profile without sensitive fields', async () => {
      const res = await request(app).get('/api/account/profile').set(asUser);

      expect(res.status).toBe(200);
      expect(res.body.profile).toEqual(
        expect.objectContaining({ id: 'user-1', username: 'alice' }),
      );
      expect(res.body.profile).not.toHaveProperty('passwordHash');
      expect(res.body.profile).not.toHaveProperty('twoFactorSecret');
      expect(res.body.profile).not.toHaveProperty('twoFactorRecoveryCodeHashes');
      expect(userRepo.findOne).toHaveBeenCalledWith({ where: { id: 'user-1' } });
    });

    it('returns 404 when the user no longer exists', async () => {
      userRepo.findOne.mockResolvedValue(null);

      const res = await request(app).get('/api/account/profile').set(asUser);

      expect(res.status).toBe(404);
    });
  });

  describe('PUT /api/account/profile', () => {
    it('updates allowed fields and strips sensitive ones from the response', async () => {
      userRepo.findOne.mockResolvedValueOnce({ ...user }).mockResolvedValueOnce(null);

      const res = await request(app)
        .put('/api/account/profile')
        .set(asUser)
        .send({ username: 'alice2', bio: 'hi' });

      expect(res.status).toBe(200);
      expect(res.body.profile).toEqual(expect.objectContaining({ username: 'alice2', bio: 'hi' }));
      expect(res.body.profile).not.toHaveProperty('passwordHash');
      expect(userRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'user-1', username: 'alice2', bio: 'hi' }),
      );
    });

    it('rejects an invalid website URL', async () => {
      const res = await request(app)
        .put('/api/account/profile')
        .set(asUser)
        .send({ website: 'not a url' });

      expect(res.status).toBe(400);
      expect(res.body.type).toBe('VALIDATION_FAILED');
      expect(userRepo.save).not.toHaveBeenCalled();
    });

    it('returns 409 when the new username is taken', async () => {
      userRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({ id: 'user-2', username: 'bob' });

      const res = await request(app)
        .put('/api/account/profile')
        .set(asUser)
        .send({ username: 'bob' });

      expect(res.status).toBe(409);
      expect(userRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/account/duplicates', () => {
    it('returns only the public fields of each duplicate', async () => {
      mergeService.detectDuplicates.mockResolvedValue([
        { ...user, id: 'user-2', walletAddress: '0xabc' },
      ]);

      const res = await request(app).get('/api/account/duplicates').set(asUser);

      expect(res.status).toBe(200);
      expect(res.body.duplicates).toHaveLength(1);
      expect(res.body.duplicates[0]).toEqual(
        expect.objectContaining({ id: 'user-2', walletAddress: '0xabc' }),
      );
      expect(res.body.duplicates[0]).not.toHaveProperty('passwordHash');
      expect(mergeService.detectDuplicates).toHaveBeenCalledWith('user-1');
    });
  });

  describe('POST /api/account/merge', () => {
    it('merges the secondary account into the authenticated one', async () => {
      mergeService.mergeAccounts.mockResolvedValue({ mergedFrom: 'user-2' });

      const res = await request(app)
        .post('/api/account/merge')
        .set(asUser)
        .send({ secondaryUserId: 'user-2' });

      expect(res.status).toBe(200);
      expect(res.body.result).toEqual({ mergedFrom: 'user-2' });
      expect(mergeService.mergeAccounts).toHaveBeenCalledWith(
        'user-1',
        'user-2',
        expect.anything(),
      );
    });

    it('rejects a body without secondaryUserId', async () => {
      const res = await request(app).post('/api/account/merge').set(asUser).send({});

      expect(res.status).toBe(400);
      expect(res.body.type).toBe('VALIDATION_FAILED');
      expect(mergeService.mergeAccounts).not.toHaveBeenCalled();
    });
  });
});
