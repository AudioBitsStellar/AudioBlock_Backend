import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/GenreController', () => ({
  GenreController: {
    listGenres: jest.fn((_req, res) => res.status(200).json({ route: 'genres' })),
    getGenreSongs: jest.fn((req, res) => res.status(200).json({ id: req.params.id })),
  },
}));

import routes from '../genreRoutes';

const app = express();
app.use('/api/genres', routes);

describe('genre routes', () => {
  it('serves the public genre list through its controller', async () => {
    const response = await request(app).get('/api/genres');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ route: 'genres' });
  });

  it('passes the route id to the songs controller, including encoded edge values', async () => {
    const response = await request(app).get('/api/genres/ambient%20music/songs');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: 'ambient music' });
  });

  it('returns 404 for an incomplete songs path', async () => {
    expect((await request(app).get('/api/genres/ambient/songs/extra')).status).toBe(404);
  });
});
