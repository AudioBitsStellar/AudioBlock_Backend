import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

// Controller handlers are stubbed so no DB calls happen.
jest.mock('../../controllers/SubscriptionTierConfigController', () => {
  const mocks: Record<string, jest.Mock> = {};
  for (const name of ['listTiers', 'upsertTier', 'deleteTier']) {
    mocks[name] = jest.fn((req: Request, res: Response) =>
      res.status(200).json({ handler: name, params: req.params, body: req.body }),
    );
  }
  return {
    SubscriptionTierConfigController: jest.fn().mockImplementation(() => mocks),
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

import subscriptionTierConfigRoutes from '../subscriptionTierConfigRoutes';

const { listTiers, upsertTier, deleteTier } = jest.requireMock(
  '../../controllers/SubscriptionTierConfigController',
).__mocks;
const { requireAuth } = jest.requireMock('../../middlewares/authMiddleware');

const app = express();
app.use(express.json());
app.use('/api/subscription-tiers', subscriptionTierConfigRoutes);

const AUTH = 'Bearer valid-token';

describe('subscriptionTierConfigRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('GET /tiers', () => {
    it('is public and wires to listTiers', async () => {
      const res = await request(app).get('/api/subscription-tiers/tiers');

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('listTiers');
      expect(listTiers).toHaveBeenCalledTimes(1);
      expect(requireAuth).not.toHaveBeenCalled();
    });
  });

  describe('PUT /tiers/:tier', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app).put('/api/subscription-tiers/tiers/pro').send({ price: 5 });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(upsertTier).not.toHaveBeenCalled();
    });

    it('rejects an invalid token with 401', async () => {
      const res = await request(app)
        .put('/api/subscription-tiers/tiers/pro')
        .set('Authorization', 'Bearer bad');

      expect(res.status).toBe(401);
      expect(upsertTier).not.toHaveBeenCalled();
    });

    it('wires to upsertTier with the :tier param and body', async () => {
      const res = await request(app)
        .put('/api/subscription-tiers/tiers/pro')
        .set('Authorization', AUTH)
        .send({ price: 5 });

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('upsertTier');
      expect(res.body.params).toEqual({ tier: 'pro' });
      expect(res.body.body).toEqual({ price: 5 });
    });

    it('passes URL-encoded tier names through decoded', async () => {
      const res = await request(app)
        .put('/api/subscription-tiers/tiers/super%20fan')
        .set('Authorization', AUTH);

      expect(res.body.params).toEqual({ tier: 'super fan' });
    });
  });

  describe('DELETE /tiers/:tier', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app).delete('/api/subscription-tiers/tiers/pro');

      expect(res.status).toBe(401);
      expect(deleteTier).not.toHaveBeenCalled();
    });

    it('wires to deleteTier when authenticated', async () => {
      const res = await request(app)
        .delete('/api/subscription-tiers/tiers/pro')
        .set('Authorization', AUTH);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('deleteTier');
      expect(res.body.params).toEqual({ tier: 'pro' });
    });
  });

  describe('unrouted paths', () => {
    it('returns 404 for PUT/DELETE without a :tier segment', async () => {
      const put = await request(app)
        .put('/api/subscription-tiers/tiers')
        .set('Authorization', AUTH);
      const del = await request(app)
        .delete('/api/subscription-tiers/tiers')
        .set('Authorization', AUTH);

      expect(put.status).toBe(404);
      expect(del.status).toBe(404);
      expect(upsertTier).not.toHaveBeenCalled();
      expect(deleteTier).not.toHaveBeenCalled();
    });

    it('returns 404 for POST /tiers', async () => {
      const res = await request(app)
        .post('/api/subscription-tiers/tiers')
        .set('Authorization', AUTH);

      expect(res.status).toBe(404);
    });
  });
});
