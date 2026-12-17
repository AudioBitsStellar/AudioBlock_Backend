import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { UserRole } from '../../entities/User';

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { get: jest.fn(), set: jest.fn(), del: jest.fn(), incr: jest.fn(), expire: jest.fn() },
}));

jest.mock('../../config/logger', () => {
  const logger: any = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = jest.fn(() => logger);
  return { __esModule: true, default: logger };
});

jest.mock('../../services/AccountSuspensionService', () => ({
  AccountSuspensionService: { isSuspended: jest.fn().mockResolvedValue(false) },
}));

// The real limiter talks to Redis; record that it ran and pass through.
jest.mock('../../middlewares/authRateLimiter', () => {
  const authRateLimiter = jest.fn((_req: any, _res: any, next: any) => next());
  return { authRateLimiter, __mocks: { authRateLimiter } };
});

jest.mock('../../controllers/AccountTypeController', () => {
  const getAccountType = jest.fn((req: any, res: any) =>
    res.status(200).json({ handler: 'getAccountType', userId: req.user.id }),
  );
  const setAccountType = jest.fn((req: any, res: any) =>
    res.status(200).json({ handler: 'setAccountType', body: req.body }),
  );
  const upgradeToArtist = jest.fn((_req: any, res: any) =>
    res.status(200).json({ handler: 'upgradeToArtist' }),
  );
  return {
    AccountTypeController: jest.fn().mockImplementation(() => ({
      getAccountType,
      setAccountType,
      upgradeToArtist,
    })),
    __mocks: { getAccountType, setAccountType, upgradeToArtist },
  };
});

import accountTypeRoutes from '../accountTypeRoutes';

const { getAccountType, setAccountType, upgradeToArtist } = jest.requireMock(
  '../../controllers/AccountTypeController',
).__mocks;
const { authRateLimiter } = jest.requireMock('../../middlewares/authRateLimiter').__mocks;
const { AccountSuspensionService } = jest.requireMock('../../services/AccountSuspensionService');

const JWT_SECRET = 'account-type-routes-test-secret';

const app = express();
app.use(express.json());
app.use('/api/auth', accountTypeRoutes);

function tokenFor(role: UserRole, id = 'user-1') {
  return jwt.sign({ id, role, email: `${id}@audioblock.io` }, JWT_SECRET, { expiresIn: '5m' });
}

describe('accountTypeRoutes', () => {
  const envBefore = { JWT_SECRET: process.env.JWT_SECRET, AUTH_MODE: process.env.AUTH_MODE };

  beforeAll(() => {
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.AUTH_MODE = 'legacy';
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(envBefore)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    AccountSuspensionService.isSuspended.mockResolvedValue(false);
  });

  const routes = [
    { method: 'get' as const, path: '/api/auth/account-type', handler: () => getAccountType },
    { method: 'post' as const, path: '/api/auth/account-type', handler: () => setAccountType },
    { method: 'post' as const, path: '/api/auth/upgrade-to-artist', handler: () => upgradeToArtist },
  ];

  describe.each(routes)('$method $path', ({ method, path, handler }) => {
    it('rejects a request without a bearer token with 401', async () => {
      const res = await request(app)[method](path);

      expect(res.status).toBe(401);
      expect(handler()).not.toHaveBeenCalled();
    });

    it('rejects an invalid token with 401', async () => {
      const res = await request(app)[method](path).set('Authorization', 'Bearer not-a-jwt');

      expect(res.status).toBe(401);
      expect(handler()).not.toHaveBeenCalled();
    });

    it('rejects an expired token with 401', async () => {
      const expired = jwt.sign({ id: 'user-1', role: UserRole.LISTENER }, JWT_SECRET, {
        expiresIn: '-1s',
      });
      const res = await request(app)[method](path).set('Authorization', `Bearer ${expired}`);

      expect(res.status).toBe(401);
      expect(handler()).not.toHaveBeenCalled();
    });

    it('rejects a suspended account with 403', async () => {
      AccountSuspensionService.isSuspended.mockResolvedValue(true);
      const res = await request(app)[method](path).set(
        'Authorization',
        `Bearer ${tokenFor(UserRole.LISTENER)}`,
      );

      expect(res.status).toBe(403);
      expect(handler()).not.toHaveBeenCalled();
    });

    it('wires an authenticated request to the controller', async () => {
      const res = await request(app)[method](path).set(
        'Authorization',
        `Bearer ${tokenFor(UserRole.LISTENER)}`,
      );

      expect(res.status).toBe(200);
      expect(handler()).toHaveBeenCalledTimes(1);
    });
  });

  it('exposes the authenticated user to the controller', async () => {
    const res = await request(app)
      .get('/api/auth/account-type')
      .set('Authorization', `Bearer ${tokenFor(UserRole.ARTIST, 'artist-42')}`);

    expect(res.body).toEqual({ handler: 'getAccountType', userId: 'artist-42' });
  });

  it('forwards the request body to setAccountType', async () => {
    const res = await request(app)
      .post('/api/auth/account-type')
      .set('Authorization', `Bearer ${tokenFor(UserRole.LISTENER)}`)
      .send({ accountType: 'artist' });

    expect(res.body).toEqual({ handler: 'setAccountType', body: { accountType: 'artist' } });
  });

  it('rate limits the mutating routes but not the read', async () => {
    const auth = `Bearer ${tokenFor(UserRole.LISTENER)}`;

    await request(app).get('/api/auth/account-type').set('Authorization', auth);
    expect(authRateLimiter).not.toHaveBeenCalled();

    await request(app).post('/api/auth/account-type').set('Authorization', auth);
    await request(app).post('/api/auth/upgrade-to-artist').set('Authorization', auth);
    expect(authRateLimiter).toHaveBeenCalledTimes(2);
  });

  it('applies the rate limiter before authentication', async () => {
    authRateLimiter.mockImplementationOnce((_req: any, res: any) =>
      res.status(429).json({ error: 'Too many requests' }),
    );

    const res = await request(app).post('/api/auth/upgrade-to-artist');

    expect(res.status).toBe(429);
    expect(upgradeToArtist).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown account-type path', async () => {
    const res = await request(app)
      .delete('/api/auth/account-type')
      .set('Authorization', `Bearer ${tokenFor(UserRole.LISTENER)}`);

    expect(res.status).toBe(404);
  });
});
