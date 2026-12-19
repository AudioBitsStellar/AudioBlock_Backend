import express from 'express';
import request from 'supertest';

const METHODS = [
  'create',
  'list',
  'curate',
  'listFollowedPlaylists',
  'getById',
  'update',
  'remove',
  'addSong',
  'removeSong',
  'reorder',
  'moveSong',
  'followPlaylist',
  'unfollowPlaylist',
  'listCollaborators',
  'addCollaborator',
  'updateCollaboratorRole',
  'removeCollaborator',
] as const;

jest.mock('../../controllers/PlaylistController', () => {
  const methods = [
    'create',
    'list',
    'curate',
    'listFollowedPlaylists',
    'getById',
    'update',
    'remove',
    'addSong',
    'removeSong',
    'reorder',
    'moveSong',
    'followPlaylist',
    'unfollowPlaylist',
    'listCollaborators',
    'addCollaborator',
    'updateCollaboratorRole',
    'removeCollaborator',
  ];
  const PlaylistController: Record<string, jest.Mock> = {};
  for (const m of methods) {
    PlaylistController[m] = jest.fn((req: any, res: any) =>
      res.status(200).json({ handler: m, params: req.params }),
    );
  }
  return { PlaylistController };
});

jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: (req: any, res: any, next: any) =>
    req.header('authorization') ? next() : res.status(401).json({ success: false }),
}));

const mockCurateLimiter = jest.fn((_req: any, _res: any, next: any) => next());
jest.mock('../../middlewares/rateLimiter', () => ({
  aiPlaylistCurationRateLimiter: (req: any, res: any, next: any) =>
    mockCurateLimiter(req, res, next),
}));

import routes from '../playlistRoutes';
import { PlaylistController } from '../../controllers/PlaylistController';

const app = express();
app.use(express.json());
app.use('/api/playlists', routes);

const AUTH = { authorization: 'Bearer test' };

type Case = [string, 'get' | 'post' | 'put' | 'patch' | 'delete', string, (typeof METHODS)[number]];

const CASES: Case[] = [
  ['create', 'post', '/api/playlists', 'create'],
  ['list', 'get', '/api/playlists', 'list'],
  ['curate', 'post', '/api/playlists/curate', 'curate'],
  ['followed list', 'get', '/api/playlists/followed', 'listFollowedPlaylists'],
  ['get by id', 'get', '/api/playlists/p1', 'getById'],
  ['update', 'put', '/api/playlists/p1', 'update'],
  ['remove', 'delete', '/api/playlists/p1', 'remove'],
  ['add song', 'post', '/api/playlists/p1/songs', 'addSong'],
  ['remove song', 'delete', '/api/playlists/p1/songs/s1', 'removeSong'],
  ['reorder', 'put', '/api/playlists/p1/reorder', 'reorder'],
  ['move song', 'patch', '/api/playlists/p1/songs/s1/position', 'moveSong'],
  ['follow', 'post', '/api/playlists/p1/follow', 'followPlaylist'],
  ['unfollow', 'delete', '/api/playlists/p1/follow', 'unfollowPlaylist'],
  ['list collaborators', 'get', '/api/playlists/p1/collaborators', 'listCollaborators'],
  ['add collaborator', 'post', '/api/playlists/p1/collaborators', 'addCollaborator'],
  ['update collaborator', 'put', '/api/playlists/p1/collaborators/u1', 'updateCollaboratorRole'],
  ['remove collaborator', 'delete', '/api/playlists/p1/collaborators/u1', 'removeCollaborator'],
];

describe('playlistRoutes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCurateLimiter.mockImplementation((_req, _res, next) => next());
  });

  describe.each(CASES)('%s (%s %s)', (_name, verb, path, method) => {
    it('rejects unauthenticated requests without reaching the controller', async () => {
      const res = await (request(app) as any)[verb](path);

      expect(res.status).toBe(401);
      expect((PlaylistController as any)[method]).not.toHaveBeenCalled();
    });

    it('wires authenticated requests to the expected controller method', async () => {
      const res = await (request(app) as any)[verb](path).set(AUTH);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(method);
      expect((PlaylistController as any)[method]).toHaveBeenCalledTimes(1);
    });
  });

  it('passes path params through to the controller', async () => {
    const res = await request(app).delete('/api/playlists/p9/songs/s7').set(AUTH);

    expect(res.body.params).toEqual({ id: 'p9', songId: 's7' });
  });

  it('serves /followed from its own handler rather than the /:id lookup', async () => {
    await request(app).get('/api/playlists/followed').set(AUTH);

    expect(PlaylistController.listFollowedPlaylists).toHaveBeenCalledTimes(1);
    expect(PlaylistController.getById).not.toHaveBeenCalled();
  });

  it('serves POST /curate from its own handler rather than a /:id route', async () => {
    await request(app).post('/api/playlists/curate').set(AUTH);

    expect(PlaylistController.curate).toHaveBeenCalledTimes(1);
    expect(PlaylistController.create).not.toHaveBeenCalled();
  });

  it('applies the AI curation rate limiter and honours its rejection', async () => {
    mockCurateLimiter.mockImplementation((_req, res) =>
      res.status(429).json({ success: false, message: 'Too many requests' }),
    );

    const res = await request(app).post('/api/playlists/curate').set(AUTH);

    expect(res.status).toBe(429);
    expect(PlaylistController.curate).not.toHaveBeenCalled();
  });

  it('does not rate limit non-curation routes', async () => {
    await request(app).get('/api/playlists').set(AUTH);

    expect(mockCurateLimiter).not.toHaveBeenCalled();
  });

  it('only authenticates before the limiter, so unauthenticated curation never hits it', async () => {
    const res = await request(app).post('/api/playlists/curate');

    expect(res.status).toBe(401);
    expect(mockCurateLimiter).not.toHaveBeenCalled();
  });

  it('returns 404 for an unsupported subroute', async () => {
    const res = await request(app).get('/api/playlists/p1/unknown').set(AUTH);

    expect(res.status).toBe(404);
  });
});
