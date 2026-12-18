import express from 'express';
import request from 'supertest';

const mockHandlers = buildHandlers();
function buildHandlers() {
  const names = [
    'prepareListing',
    'submitListing',
    'prepareBuy',
    'submitBuy',
    'prepareAuction',
    'submitAuction',
    'prepareBid',
    'submitBid',
  ];
  return Object.fromEntries(
    names.map((name) => [
      name,
      jest.fn((req: any, res: any) => res.status(200).json({ name, body: req.body })),
    ]),
  ) as Record<string, jest.Mock>;
}

jest.mock('../../controllers/MarketplaceController', () => ({
  MarketplaceController: new Proxy({}, { get: (_t, prop: string) => mockHandlers[prop] }),
}));
// Role is taken from the x-role header: missing => 401, wrong role => 403.
const mockRoleGuard =
  (...allowed: string[]) =>
  (req: any, res: any, next: any) => {
    const role = req.header('x-role');
    if (!role) return res.sendStatus(401);
    return allowed.includes(role) ? next() : res.sendStatus(403);
  };
jest.mock('../../middlewares/authMiddleware', () => ({
  authArtistMiddleware: (req: any, res: any, next: any) =>
    mockRoleGuard('ARTIST', 'ADMIN')(req, res, next),
  authListenerMiddleware: (req: any, res: any, next: any) =>
    mockRoleGuard('LISTENER', 'ADMIN')(req, res, next),
}));
const mockIdempotencyInvoked = jest.fn();
jest.mock('../../middlewares/idempotency', () => ({
  idempotency: () => (_req: any, _res: any, next: any) => {
    mockIdempotencyInvoked();
    next();
  },
}));
jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { incr: jest.fn().mockResolvedValue(1), expire: jest.fn().mockResolvedValue(1) },
}));

import routes from '../marketplaceRoutes';

const app = express();
app.use(express.json());
app.use('/api/marketplace', routes);

const artistRoutes = [
  ['/prepare-listing', 'prepareListing'],
  ['/submit-listing', 'submitListing'],
  ['/prepare-auction', 'prepareAuction'],
  ['/submit-auction', 'submitAuction'],
] as const;
const listenerRoutes = [
  ['/prepare-buy', 'prepareBuy'],
  ['/submit-buy', 'submitBuy'],
  ['/prepare-bid', 'prepareBid'],
  ['/submit-bid', 'submitBid'],
] as const;
const isSubmit = (path: string) => path.startsWith('/submit-');
// Valid body for submit routes; prepare routes have no DTO.
const bodyFor = (path: string) => (isSubmit(path) ? { signedXdr: 'AAAA' } : { nftId: 'n1' });

describe('marketplace routes', () => {
  beforeEach(() => jest.clearAllMocks());

  describe.each([
    ['artist', artistRoutes, 'ARTIST', 'LISTENER'],
    ['listener', listenerRoutes, 'LISTENER', 'ARTIST'],
  ] as const)('%s-guarded routes', (_label, routeTable, allowedRole, wrongRole) => {
    it.each(routeTable)('%s rejects unauthenticated requests', async (path, handler) => {
      const response = await request(app).post(`/api/marketplace${path}`).send(bodyFor(path));
      expect(response.status).toBe(401);
      expect(mockHandlers[handler]).not.toHaveBeenCalled();
    });

    it.each(routeTable)('%s rejects the wrong role', async (path, handler) => {
      const response = await request(app)
        .post(`/api/marketplace${path}`)
        .set('x-role', wrongRole)
        .send(bodyFor(path));
      expect(response.status).toBe(403);
      expect(mockHandlers[handler]).not.toHaveBeenCalled();
    });

    it.each(routeTable)(
      '%s routes an authorised request to its controller',
      async (path, handler) => {
        const response = await request(app)
          .post(`/api/marketplace${path}`)
          .set('x-role', allowedRole)
          .send(bodyFor(path));
        expect(response.status).toBe(200);
        expect(response.body.name).toBe(handler);
        expect(mockHandlers[handler]).toHaveBeenCalledTimes(1);
      },
    );
  });

  it('allows ADMIN on both artist and listener routes (edge case)', async () => {
    const listing = await request(app)
      .post('/api/marketplace/prepare-listing')
      .set('x-role', 'ADMIN')
      .send({});
    const buy = await request(app)
      .post('/api/marketplace/prepare-buy')
      .set('x-role', 'ADMIN')
      .send({});
    expect(listing.status).toBe(200);
    expect(buy.status).toBe(200);
  });

  describe('submit routes validate signedXdr', () => {
    const submitRoutes = [...artistRoutes, ...listenerRoutes].filter(([p]) => isSubmit(p));

    it.each(submitRoutes)('%s rejects a missing signedXdr with 400', async (path, handler) => {
      const role = path.endsWith('listing') || path.endsWith('auction') ? 'ARTIST' : 'LISTENER';
      const response = await request(app)
        .post(`/api/marketplace${path}`)
        .set('x-role', role)
        .send({});
      expect(response.status).toBe(400);
      expect(mockHandlers[handler]).not.toHaveBeenCalled();
    });

    it('rejects an empty or non-string signedXdr', async () => {
      for (const signedXdr of ['', 123]) {
        const response = await request(app)
          .post('/api/marketplace/submit-buy')
          .set('x-role', 'LISTENER')
          .send({ signedXdr });
        expect(response.status).toBe(400);
      }
      expect(mockHandlers.submitBuy).not.toHaveBeenCalled();
    });

    it('strips unknown properties before reaching the controller', async () => {
      const response = await request(app)
        .post('/api/marketplace/submit-bid')
        .set('x-role', 'LISTENER')
        .send({ signedXdr: 'AAAA', extra: 'x' });
      expect(response.status).toBe(200);
      expect(response.body.body).toEqual({ signedXdr: 'AAAA' });
    });

    it('runs idempotency on submit routes only after auth succeeds', async () => {
      await request(app).post('/api/marketplace/submit-buy').send({ signedXdr: 'AAAA' });
      expect(mockIdempotencyInvoked).not.toHaveBeenCalled();
      await request(app)
        .post('/api/marketplace/submit-buy')
        .set('x-role', 'LISTENER')
        .send({ signedXdr: 'AAAA' });
      expect(mockIdempotencyInvoked).toHaveBeenCalledTimes(1);
    });
  });

  it('returns 404 for unknown paths and non-POST methods', async () => {
    expect((await request(app).get('/api/marketplace/prepare-listing')).status).toBe(404);
    expect(
      (await request(app).post('/api/marketplace/unknown').set('x-role', 'ADMIN')).status,
    ).toBe(404);
  });
});
