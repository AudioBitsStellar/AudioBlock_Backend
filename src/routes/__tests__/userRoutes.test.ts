import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

// Controller handlers are stubbed so no DB calls happen.
jest.mock('../../controllers/UserController', () => {
  const names = [
    'updateProfile',
    'getOwnProfile',
    'getUserByWalletAddress',
    'getPublicProfile',
    'getUserById',
    'getAllUsers',
    'updateUser',
    'deleteUser',
  ];
  const mocks: Record<string, jest.Mock> = {};
  for (const name of names) {
    mocks[name] = jest.fn((req: Request, res: Response) =>
      res.status(200).json({ handler: name, params: req.params }),
    );
  }
  return {
    UserController: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

// Stand-in for requireAuth: accepts only `Bearer valid-token`, mirroring the
// real middleware's 401 contract without touching JWT/Privy verification.
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: jest.fn((req: Request, res: Response, next: NextFunction) => {
    if (req.headers.authorization !== 'Bearer valid-token') {
      res
        .status(401)
        .json({ success: false, message: 'Authentication required', type: 'UNAUTHORIZED' });
      return;
    }
    (req as Request & { user?: { id: string } }).user = { id: 'user-1' };
    next();
  }),
}));

import userRoutes from '../userRoutes';

const mocks = jest.requireMock('../../controllers/UserController').__mocks as Record<
  string,
  jest.Mock
>;
const { requireAuth } = jest.requireMock('../../middlewares/authMiddleware');

const app = express();
app.use(express.json());
app.use('/api/users', userRoutes);

const AUTH = 'Bearer valid-token';

describe('userRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('protected routes reject unauthenticated requests', () => {
    const cases: Array<[string, 'get' | 'put' | 'delete', string, string]> = [
      ['GET /profile', 'get', '/api/users/profile', 'getOwnProfile'],
      ['PUT /profile', 'put', '/api/users/profile', 'updateProfile'],
      ['GET /', 'get', '/api/users', 'getAllUsers'],
      ['PUT /:id', 'put', '/api/users/user-1', 'updateUser'],
      ['DELETE /:id', 'delete', '/api/users/user-1', 'deleteUser'],
    ];

    it.each(cases)(
      '%s returns 401 and never reaches the controller',
      async (_l, method, url, handler) => {
        const res = await request(app)[method](url);

        expect(res.status).toBe(401);
        expect(res.body.success).toBe(false);
        expect(mocks[handler]).not.toHaveBeenCalled();
      },
    );

    it.each(cases)('%s rejects a malformed token', async (_l, method, url, handler) => {
      const res = await request(app)[method](url).set('Authorization', 'Bearer nope');

      expect(res.status).toBe(401);
      expect(mocks[handler]).not.toHaveBeenCalled();
    });
  });

  describe('authenticated routing', () => {
    it.each([
      ['get', '/api/users/profile', 'getOwnProfile'],
      ['put', '/api/users/profile', 'updateProfile'],
      ['get', '/api/users', 'getAllUsers'],
      ['put', '/api/users/abc', 'updateUser'],
      ['delete', '/api/users/abc', 'deleteUser'],
    ] as const)('%s %s wires to %s', async (method, url, handler) => {
      const res = await request(app)[method](url).set('Authorization', AUTH);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(handler);
      expect(requireAuth).toHaveBeenCalledTimes(1);
      expect(mocks[handler]).toHaveBeenCalledTimes(1);
    });

    it('passes the :id param through to updateUser', async () => {
      const res = await request(app).put('/api/users/abc-123').set('Authorization', AUTH);

      expect(res.body.params).toEqual({ id: 'abc-123' });
    });
  });

  describe('public routes', () => {
    it.each([
      ['/api/users/wallet/GABC', 'getUserByWalletAddress', { walletAddress: 'GABC' }],
      ['/api/users/u-1/public', 'getPublicProfile', { id: 'u-1' }],
      ['/api/users/u-1', 'getUserById', { id: 'u-1' }],
    ])('GET %s is served without auth by %s', async (url, handler, params) => {
      const res = await request(app).get(url);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(handler);
      expect(res.body.params).toEqual(params);
      expect(requireAuth).not.toHaveBeenCalled();
    });
  });

  describe('route ordering', () => {
    it('GET /profile resolves to getOwnProfile, not getUserById', async () => {
      await request(app).get('/api/users/profile').set('Authorization', AUTH);

      expect(mocks.getOwnProfile).toHaveBeenCalledTimes(1);
      expect(mocks.getUserById).not.toHaveBeenCalled();
    });

    it('GET /profile without auth does not fall through to the public :id route', async () => {
      const res = await request(app).get('/api/users/profile');

      expect(res.status).toBe(401);
      expect(mocks.getUserById).not.toHaveBeenCalled();
    });
  });

  it('returns 404 for unsupported methods on public paths', async () => {
    const res = await request(app).post('/api/users/u-1/public');

    expect(res.status).toBe(404);
  });
});
