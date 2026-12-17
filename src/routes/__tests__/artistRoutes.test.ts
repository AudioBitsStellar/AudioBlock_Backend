import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/ArtistProfileController', () => ({
  ArtistProfileController: jest.fn().mockImplementation(() => ({
    applyForVerification: jest.fn((_req, res) => res.status(200).json({ route: 'apply-verification' })),
    getMyVerification: jest.fn((_req, res) => res.status(200).json({ route: 'my-verification' })),
    getVerificationBadge: jest.fn((_req, res) => res.status(200).json({ route: 'verification-badge' })),
    updateProfile: jest.fn((_req, res) => res.status(200).json({ route: 'update-profile' })),
  })),
}));
jest.mock('../../controllers/ArtistOnChainController', () => ({
  ArtistOnChainController: jest.fn().mockImplementation(() => ({
    connectWallet: jest.fn((_req, res) => res.status(200).json({ route: 'connect-wallet' })),
    prepareSetup: jest.fn((_req, res) => res.status(200).json({ route: 'prepare-setup' })),
    submitSetup: jest.fn((_req, res) => res.status(200).json({ route: 'submit-setup' })),
  })),
}));
jest.mock('../../controllers/ArtistMetadataController', () => ({
  getMetadata: jest.fn((_req, res) => res.status(200).json({ route: 'metadata' })),
}));
jest.mock('../../controllers/SongController', () => ({
  getArtistStats: jest.fn((_req, res) => res.status(200).json({ route: 'stats' })),
}));
jest.mock('../../controllers/ArtistAnalyticsController', () => ({
  exportCsv: jest.fn((_req, res) => res.status(200).json({ route: 'analytics-export' })),
}));
jest.mock('../../middlewares/authMiddleware', () => {
  const guard = (req: any, res: any, next: any) => (req.header('authorization') ? next() : res.sendStatus(401));
  return {
    authArtistMiddleware: guard,
    requireArtistAndVerified: guard,
    optionalAuth: (_req: any, _res: any, next: any) => next(),
  };
});
jest.mock('../../middlewares/validate', () => ({
  validateDTO: () => (_req: any, _res: any, next: any) => next(),
}));
jest.mock('../../middlewares/upload', () => ({
  upload: { fields: () => (_req: any, _res: any, next: any) => next() },
}));

import routes from '../artistRoutes';

const app = express();
app.use(express.json());
app.use('/api/artists', routes);

describe('artist routes', () => {
  it('rejects unauthenticated calls to every artist-only endpoint', async () => {
    const requests = [
      request(app).post('/api/artists/verify/apply'),
      request(app).get('/api/artists/verify/me'),
      request(app).get('/api/artists/analytics/export'),
      request(app).patch('/api/artists/update-profile'),
      request(app).post('/api/artists/onchain/connect-wallet'),
      request(app).post('/api/artists/onchain/prepare-setup'),
      request(app).post('/api/artists/onchain/submit-setup'),
    ];
    for (const pending of requests) expect((await pending).status).toBe(401);
  });

  it('keeps public artist endpoints public and wires their controllers', async () => {
    const cases = [
      ['/api/artists/a1/verification', 'verification-badge'],
      ['/api/artists/a1/metadata', 'metadata'],
      ['/api/artists/a1/stats', 'stats'],
    ] as const;
    for (const [path, route] of cases) {
      const response = await request(app).get(path);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ route });
    }
  });

  it('dispatches authenticated workflow and profile requests to their controllers', async () => {
    const cases = [
      ['post', '/api/artists/verify/apply', 'apply-verification'],
      ['get', '/api/artists/verify/me', 'my-verification'],
      ['get', '/api/artists/analytics/export', 'analytics-export'],
      ['patch', '/api/artists/update-profile', 'update-profile'],
      ['post', '/api/artists/onchain/connect-wallet', 'connect-wallet'],
      ['post', '/api/artists/onchain/prepare-setup', 'prepare-setup'],
      ['post', '/api/artists/onchain/submit-setup', 'submit-setup'],
    ] as const;
    for (const [method, path, route] of cases) {
      const response = await request(app)[method](path).set('authorization', 'Bearer test');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ route });
    }
  });

  it('does not match an unknown artist subroute', async () => {
    expect((await request(app).get('/api/artists/a1/unknown')).status).toBe(404);
  });
});
