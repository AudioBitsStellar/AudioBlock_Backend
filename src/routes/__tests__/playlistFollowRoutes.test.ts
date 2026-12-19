import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/PlaylistFollowController', () => {
  const handlers = {
    follow: jest.fn((_req: any, res: any) => res.status(201).json({ handler: 'follow' })),
    unfollow: jest.fn((req: any, res: any) =>
      res.status(200).json({ handler: 'unfollow', params: req.params }),
    ),
    getMyFollows: jest.fn((_req: any, res: any) => res.status(200).json({ handler: 'mine' })),
    getFollowers: jest.fn((req: any, res: any) =>
      res.status(200).json({ handler: 'followers', params: req.params }),
    ),
  };
  return {
    PlaylistFollowController: jest.fn().mockImplementation(() => handlers),
    __handlers: handlers,
  };
});

jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: (req: any, res: any, next: any) =>
    req.header('authorization') ? next() : res.status(401).json({ success: false }),
}));

import routes from '../playlistFollowRoutes';

const handlers = jest.requireMock('../../controllers/PlaylistFollowController').__handlers;

const app = express();
app.use(express.json());
app.use('/api/playlists', routes);

const AUTH = { authorization: 'Bearer test' };

describe('playlistFollowRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rejects unauthenticated requests on every route', async () => {
    const responses = await Promise.all([
      request(app).post('/api/playlists/follow').send({ playlistId: 'p1' }),
      request(app).delete('/api/playlists/follow/p1'),
      request(app).get('/api/playlists/followed'),
      request(app).get('/api/playlists/p1/followers'),
    ]);

    responses.forEach((res) => expect(res.status).toBe(401));
    Object.values(handlers).forEach((h: any) => expect(h).not.toHaveBeenCalled());
  });

  it('POST /follow routes to the follow handler', async () => {
    const res = await request(app)
      .post('/api/playlists/follow')
      .set(AUTH)
      .send({ playlistId: 'p1' });

    expect(res.status).toBe(201);
    expect(handlers.follow).toHaveBeenCalledTimes(1);
    expect(handlers.follow.mock.calls[0][0].body).toEqual({ playlistId: 'p1' });
  });

  it('DELETE /follow/:playlistId routes to unfollow with the param', async () => {
    const res = await request(app).delete('/api/playlists/follow/p42').set(AUTH);

    expect(res.status).toBe(200);
    expect(res.body.params).toEqual({ playlistId: 'p42' });
    expect(handlers.unfollow).toHaveBeenCalledTimes(1);
  });

  it('GET /followed routes to getMyFollows', async () => {
    const res = await request(app).get('/api/playlists/followed').set(AUTH);

    expect(res.status).toBe(200);
    expect(res.body.handler).toBe('mine');
    expect(handlers.getFollowers).not.toHaveBeenCalled();
  });

  it('GET /:playlistId/followers routes to getFollowers with the param', async () => {
    const res = await request(app).get('/api/playlists/p7/followers').set(AUTH);

    expect(res.status).toBe(200);
    expect(res.body.params).toEqual({ playlistId: 'p7' });
    expect(handlers.getFollowers).toHaveBeenCalledTimes(1);
  });

  it('does not expose unsupported methods or paths', async () => {
    expect((await request(app).get('/api/playlists/follow').set(AUTH)).status).toBe(404);
    expect((await request(app).put('/api/playlists/follow/p1').set(AUTH)).status).toBe(404);
    expect((await request(app).delete('/api/playlists/follow').set(AUTH)).status).toBe(404);
  });
});
