import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/ArtistProfileController', () => ({
  ArtistProfileController: jest.fn().mockImplementation(() => ({
    applyForVerification: jest.fn((_req, res) =>
      res.status(200).json({ route: 'apply-verification' }),
    ),
    getMyVerification: jest.fn((_req, res) => res.status(200).json({ route: 'my-verification' })),
    getVerificationBadge: jest.fn((_req, res) =>
      res.status(200).json({ route: 'verification-badge' }),
    ),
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
  ArtistMetadataController: {
    getMetadata: jest.fn((_req, res) => res.status(200).json({ route: 'metadata' })),
  },
}));
jest.mock('../../controllers/SongController', () => ({
  SongController: {
    getArtistStats: jest.fn((_req, res) => res.status(200).json({ route: 'stats' })),
  },
}));
jest.mock('../../controllers/ArtistAnalyticsController', () => ({
  ArtistAnalyticsController: {
    exportCsv: jest.fn((_req, res) => res.status(200).json({ route: 'analytics-export' })),
  },
}));
jest.mock('../../middlewares/authMiddleware', () => {
  const guard = (req: any, res: any, next: any) =>
    req.header('authorization') ? next() : res.sendStatus(401);
  return {
    authArtistMiddleware: guard,
    requireArtistAndVerified: guard,
    optionalAuth: (_req: any, _res: any, next: any) => next(),
  };
});
// Validation failures go through the error logger, which dedups via Redis.
jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { incr: jest.fn().mockResolvedValue(1), expire: jest.fn() },
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../middlewares/upload', () => ({
  upload: { fields: () => (_req: any, _res: any, next: any) => next() },
}));

import routes from '../artistRoutes';

const validBodies = {
  apply: {
    displayNameProof: 'Official artist page',
    socialLinks: ['https://example.com/artist'],
    musicLinks: ['https://example.com/music'],
  },
  connect: { stellarPublicKey: `G${'A'.repeat(55)}` },
  prepare: { cid: 'bafybeigdyrzt' },
  submit: { signedXdr: 'AAAA' },
};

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
      ['post', '/api/artists/verify/apply', 'apply-verification', validBodies.apply],
      ['get', '/api/artists/verify/me', 'my-verification', undefined],
      ['get', '/api/artists/analytics/export', 'analytics-export', undefined],
      ['patch', '/api/artists/update-profile', 'update-profile', undefined],
      ['post', '/api/artists/onchain/connect-wallet', 'connect-wallet', validBodies.connect],
      ['post', '/api/artists/onchain/prepare-setup', 'prepare-setup', validBodies.prepare],
      ['post', '/api/artists/onchain/submit-setup', 'submit-setup', validBodies.submit],
    ] as const;
    for (const [method, path, route, body] of cases) {
      const pending = request(app)[method](path).set('authorization', 'Bearer test');
      const response = await (body ? pending.send(body) : pending);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ route });
    }
  });

  it('rejects empty bodies on every validated endpoint before reaching the controller', async () => {
    const paths = [
      '/api/artists/verify/apply',
      '/api/artists/onchain/connect-wallet',
      '/api/artists/onchain/prepare-setup',
      '/api/artists/onchain/submit-setup',
    ];
    for (const path of paths) {
      const response = await request(app).post(path).set('authorization', 'Bearer test').send({});
      expect(response.status).toBe(400);
      expect(response.body.route).toBeUndefined();
    }
  });

  it('rejects a malformed Stellar public key on connect-wallet', async () => {
    const response = await request(app)
      .post('/api/artists/onchain/connect-wallet')
      .set('authorization', 'Bearer test')
      .send({ stellarPublicKey: 'not-a-stellar-key' });
    expect(response.status).toBe(400);
    expect(response.body.route).toBeUndefined();
  });

  it('rejects verification applications with non-http links', async () => {
    const response = await request(app)
      .post('/api/artists/verify/apply')
      .set('authorization', 'Bearer test')
      .send({ ...validBodies.apply, socialLinks: ['ftp://example.com/artist'] });
    expect(response.status).toBe(400);
    expect(response.body.route).toBeUndefined();
  });

  it('does not match an unknown artist subroute', async () => {
    expect((await request(app).get('/api/artists/a1/unknown')).status).toBe(404);
  });
});
