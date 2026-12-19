import express from 'express';
import request from 'supertest';

const mockController = {
  listPerks: jest.fn((req, res) =>
    res.status(200).json({ action: 'list', id: req.params.artistId }),
  ),
  listMyPerks: jest.fn((_req, res) => res.status(200).json({ action: 'listMine' })),
  createPerk: jest.fn((req, res) => res.status(201).json({ action: 'create', body: req.body })),
  updatePerk: jest.fn((req, res) =>
    res.status(200).json({ action: 'update', id: req.params.id, body: req.body }),
  ),
  deletePerk: jest.fn((req, res) => res.status(200).json({ action: 'delete', id: req.params.id })),
};

jest.mock('../../controllers/FanPerkController', () => ({
  FanPerkController: jest.fn().mockImplementation(() => mockController),
}));
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: (req: any, res: any, next: any) =>
    req.header('authorization') ? next() : res.sendStatus(401),
}));

import routes from '../fanPerkRoutes';

const app = express();
app.use(express.json());
app.use('/api', routes);

const AUTH = 'Bearer test';

describe('fanPerk routes', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('GET /artists/:artistId/perks (public)', () => {
    it('is reachable without auth and passes the artist id to the controller', async () => {
      const response = await request(app).get('/api/artists/artist-1/perks');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ action: 'list', id: 'artist-1' });
      expect(mockController.listPerks).toHaveBeenCalledTimes(1);
    });
  });

  describe('GET /artists/me/perks', () => {
    it('rejects unauthenticated requests without calling the controller', async () => {
      const response = await request(app).get('/api/artists/me/perks');
      expect(response.status).toBe(401);
      expect(mockController.listMyPerks).not.toHaveBeenCalled();
    });

    it('routes to listMyPerks (not the public :artistId route) when authenticated', async () => {
      const response = await request(app).get('/api/artists/me/perks').set('authorization', AUTH);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ action: 'listMine' });
      expect(mockController.listPerks).not.toHaveBeenCalled();
    });
  });

  describe('POST /artists/me/perks', () => {
    it('rejects unauthenticated requests', async () => {
      const response = await request(app).post('/api/artists/me/perks').send({ title: 'Meet' });
      expect(response.status).toBe(401);
      expect(mockController.createPerk).not.toHaveBeenCalled();
    });

    it('forwards the body to createPerk when authenticated', async () => {
      const response = await request(app)
        .post('/api/artists/me/perks')
        .set('authorization', AUTH)
        .send({ title: 'Meet' });
      expect(response.status).toBe(201);
      expect(response.body).toEqual({ action: 'create', body: { title: 'Meet' } });
    });
  });

  describe('PUT /artists/me/perks/:id', () => {
    it('rejects unauthenticated requests', async () => {
      const response = await request(app).put('/api/artists/me/perks/p1').send({ title: 'x' });
      expect(response.status).toBe(401);
      expect(mockController.updatePerk).not.toHaveBeenCalled();
    });

    it('forwards id and body to updatePerk when authenticated', async () => {
      const response = await request(app)
        .put('/api/artists/me/perks/p1')
        .set('authorization', AUTH)
        .send({ title: 'x' });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ action: 'update', id: 'p1', body: { title: 'x' } });
    });
  });

  describe('DELETE /artists/me/perks/:id', () => {
    it('rejects unauthenticated requests', async () => {
      const response = await request(app).delete('/api/artists/me/perks/p1');
      expect(response.status).toBe(401);
      expect(mockController.deletePerk).not.toHaveBeenCalled();
    });

    it('forwards the id to deletePerk when authenticated', async () => {
      const response = await request(app)
        .delete('/api/artists/me/perks/p1')
        .set('authorization', AUTH);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ action: 'delete', id: 'p1' });
    });
  });

  describe('unsupported routes', () => {
    it('returns 404 for unknown paths and unsupported methods', async () => {
      expect((await request(app).get('/api/artists/artist-1')).status).toBe(404);
      expect(
        (await request(app).patch('/api/artists/me/perks/p1').set('authorization', AUTH)).status,
      ).toBe(404);
    });
  });
});
