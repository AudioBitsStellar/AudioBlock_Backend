import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../controllers/RoyaltyPayoutController', () => ({
  RoyaltyPayoutController: {
    exportHistory: jest.fn((_req: Request, res: Response) => res.status(200).json({ handler: 'exportHistory' })),
  },
}));

jest.mock('../../middlewares/authMiddleware', () => ({
  authArtistMiddleware: jest.fn((req: Request, res: Response, next: NextFunction) => {
    if (req.headers.authorization !== 'Bearer artist-token') {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }
    next();
  }),
}));

import royaltyPayoutRoutes from '../royaltyPayoutRoutes';

const { exportHistory } = jest.requireMock('../../controllers/RoyaltyPayoutController').RoyaltyPayoutController;
const app = express();
app.use('/api/royalty-payouts', royaltyPayoutRoutes);

describe('royaltyPayoutRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rejects unauthenticated and unauthorized artists', async () => {
    for (const authorization of [undefined, 'Bearer user-token']) {
      const req = request(app).get('/api/royalty-payouts/export');
      if (authorization) req.set('Authorization', authorization);
      const res = await req;
      expect(res.status).toBe(401);
    }
    expect(exportHistory).not.toHaveBeenCalled();
  });

  it('routes an authenticated artist export to exportHistory', async () => {
    const res = await request(app).get('/api/royalty-payouts/export').set('Authorization', 'Bearer artist-token');
    expect(res.status).toBe(200);
    expect(res.body.handler).toBe('exportHistory');
    expect(exportHistory).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for an unsupported path', async () => {
    const res = await request(app).get('/api/royalty-payouts/missing').set('Authorization', 'Bearer artist-token');
    expect(res.status).toBe(404);
  });
});
