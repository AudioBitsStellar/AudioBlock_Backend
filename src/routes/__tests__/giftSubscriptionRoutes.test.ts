import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

const mockHandlers: Record<string, jest.Mock> = {};
const mockHandlerNames = ['sendGift', 'listGifts', 'acceptGift', 'declineGift'];
for (const name of mockHandlerNames) {
  mockHandlers[name] = jest.fn((req: Request, res: Response) => res.status(200).json({ handler: name, body: req.body, id: req.params.id }));
}

jest.mock('../../controllers/GiftSubscriptionController', () => ({
  GiftSubscriptionController: jest.fn().mockImplementation(() => mockHandlers),
}));

jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: jest.fn((req: Request, res: Response, next: NextFunction) => {
    if (req.headers.authorization !== 'Bearer valid-token') {
      res.status(401).json({ message: 'Authentication required' });
      return;
    }
    next();
  }),
}));

import giftSubscriptionRoutes from '../giftSubscriptionRoutes';

const app = express();
app.use(express.json());
app.use('/api/gifts', giftSubscriptionRoutes);
const auth = (req: request.Test) => req.set('Authorization', 'Bearer valid-token');

describe('giftSubscriptionRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['post', '/api/gifts/gift', 'sendGift'],
    ['get', '/api/gifts/gifts', 'listGifts'],
    ['post', '/api/gifts/gift/gift-1/accept', 'acceptGift'],
    ['post', '/api/gifts/gift/gift-1/decline', 'declineGift'],
  ] as const)('%s %s rejects unauthenticated requests', async (method, url, handler) => {
    const res = await request(app)[method](url).send({ recipientId: 'user-2' });
    expect(res.status).toBe(401);
    expect(mockHandlers[handler]).not.toHaveBeenCalled();
  });

  it.each([
    ['post', '/api/gifts/gift', 'sendGift'],
    ['get', '/api/gifts/gifts', 'listGifts'],
    ['post', '/api/gifts/gift/gift-1/accept', 'acceptGift'],
    ['post', '/api/gifts/gift/gift-1/decline', 'declineGift'],
  ] as const)('%s %s wires to %s', async (method, url, handler) => {
    const res = await auth(request(app)[method](url)).send({ recipientId: 'user-2' });
    expect(res.status).toBe(200);
    expect(res.body.handler).toBe(handler);
    expect(mockHandlers[handler]).toHaveBeenCalledTimes(1);
  });

  it('passes a missing id value through as the empty route segment does not match', async () => {
    const res = await auth(request(app).post('/api/gifts/gift//accept')).send({});
    expect(res.status).toBe(404);
    expect(mockHandlers.acceptGift).not.toHaveBeenCalled();
  });
});
