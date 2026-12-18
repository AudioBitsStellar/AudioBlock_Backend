import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

// Controller handlers are stubbed so no DB or payment calls happen.
jest.mock('../../controllers/SubscriptionController', () => {
  const mocks: Record<string, jest.Mock> = {};
  for (const name of ['getMySubscription', 'createOrUpgradeSubscription', 'cancelSubscription']) {
    mocks[name] = jest.fn((req: Request, res: Response) =>
      res.status(200).json({ handler: name, body: req.body }),
    );
  }
  return {
    SubscriptionController: jest.fn().mockImplementation(() => mocks),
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

import subscriptionRoutes from '../subscriptionRoutes';
import { SubscriptionTier } from '../../entities/Subscription';

const { getMySubscription, createOrUpgradeSubscription, cancelSubscription } = jest.requireMock(
  '../../controllers/SubscriptionController',
).__mocks;

const app = express();
app.use(express.json());
app.use('/api/subscriptions', subscriptionRoutes);

const AUTH = 'Bearer valid-token';
const validTier = Object.values(SubscriptionTier)[0];

describe('subscriptionRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('router-wide auth guard', () => {
    it.each([
      ['get', '/api/subscriptions/me/subscription', getMySubscription],
      ['post', '/api/subscriptions', createOrUpgradeSubscription],
      ['delete', '/api/subscriptions', cancelSubscription],
    ] as const)('%s %s returns 401 without a token', async (method, url, handler) => {
      const res = await request(app)[method](url).send({ tier: validTier });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(handler).not.toHaveBeenCalled();
    });

    it('rejects an invalid token', async () => {
      const res = await request(app)
        .get('/api/subscriptions/me/subscription')
        .set('Authorization', 'Bearer bad');

      expect(res.status).toBe(401);
      expect(getMySubscription).not.toHaveBeenCalled();
    });
  });

  describe('GET /me/subscription', () => {
    it('wires to getMySubscription when authenticated', async () => {
      const res = await request(app)
        .get('/api/subscriptions/me/subscription')
        .set('Authorization', AUTH);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('getMySubscription');
    });
  });

  describe('POST /', () => {
    it('wires to createOrUpgradeSubscription with a valid body', async () => {
      const res = await request(app)
        .post('/api/subscriptions')
        .set('Authorization', AUTH)
        .send({ tier: validTier });

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('createOrUpgradeSubscription');
      expect(res.body.body.tier).toBe(validTier);
    });

    it('accepts an optional ISO endDate', async () => {
      const res = await request(app)
        .post('/api/subscriptions')
        .set('Authorization', AUTH)
        .send({ tier: validTier, endDate: '2030-01-01T00:00:00.000Z' });

      expect(res.status).toBe(200);
      expect(res.body.body.endDate).toBe('2030-01-01T00:00:00.000Z');
    });

    it('rejects an unknown tier with 400 before the controller', async () => {
      const res = await request(app)
        .post('/api/subscriptions')
        .set('Authorization', AUTH)
        .send({ tier: 'platinum-ultra' });

      expect(res.status).toBe(400);
      expect(createOrUpgradeSubscription).not.toHaveBeenCalled();
    });

    it('rejects a missing body with 400', async () => {
      const res = await request(app).post('/api/subscriptions').set('Authorization', AUTH).send({});

      expect(res.status).toBe(400);
      expect(createOrUpgradeSubscription).not.toHaveBeenCalled();
    });

    it('rejects a malformed endDate with 400', async () => {
      const res = await request(app)
        .post('/api/subscriptions')
        .set('Authorization', AUTH)
        .send({ tier: validTier, endDate: 'not-a-date' });

      expect(res.status).toBe(400);
      expect(createOrUpgradeSubscription).not.toHaveBeenCalled();
    });

    it('checks auth before validation (401 wins over 400)', async () => {
      const res = await request(app).post('/api/subscriptions').send({});

      expect(res.status).toBe(401);
    });

    it('strips unknown properties from the body', async () => {
      const res = await request(app)
        .post('/api/subscriptions')
        .set('Authorization', AUTH)
        .send({ tier: validTier, isAdmin: true });

      expect(res.status).toBe(200);
      expect(res.body.body).not.toHaveProperty('isAdmin');
    });
  });

  describe('DELETE /', () => {
    it('wires to cancelSubscription when authenticated', async () => {
      const res = await request(app).delete('/api/subscriptions').set('Authorization', AUTH);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('cancelSubscription');
    });
  });
});
