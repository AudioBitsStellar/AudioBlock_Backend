import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/SaveController', () => ({
  SaveController: jest.fn().mockImplementation(() => ({
    getMyLibrary: jest.fn((_req, res) => res.status(200).json({ route: 'library' })),
    getMyCollections: jest.fn((_req, res) => res.status(200).json({ route: 'collections' })),
  })),
}));
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: (req: any, res: any, next: any) =>
    req.header('authorization') ? next() : res.sendStatus(401),
}));

import routes from '../libraryRoutes';

const app = express();
app.use('/api/users', routes);

describe('library routes', () => {
  it('rejects unauthenticated requests to both endpoints', async () => {
    expect((await request(app).get('/api/users/me/library')).status).toBe(401);
    expect((await request(app).get('/api/users/me/library/collections')).status).toBe(401);
  });

  it('routes authenticated requests to the matching controller methods', async () => {
    const library = await request(app)
      .get('/api/users/me/library')
      .set('authorization', 'Bearer test');
    const collections = await request(app)
      .get('/api/users/me/library/collections')
      .set('authorization', 'Bearer test');

    expect(library.status).toBe(200);
    expect(library.body).toEqual({ route: 'library' });
    expect(collections.status).toBe(200);
    expect(collections.body).toEqual({ route: 'collections' });
  });

  it('returns 404 for an unsupported library subroute', async () => {
    expect(
      (await request(app).get('/api/users/me/library/unknown').set('authorization', 'Bearer test'))
        .status,
    ).toBe(404);
  });
});
