import express from 'express';
import request from 'supertest';
import { AppError } from '../../errors/AppError';

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { set: jest.fn().mockResolvedValue('OK'), incr: jest.fn(), expire: jest.fn() },
}));

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

// Header-driven stand-ins for the real guards: `x-test-user` authenticates the
// request, `x-test-role` sets the caller's role. Status codes mirror the real
// middleware (401 unauthenticated, 403 wrong role).
jest.mock('../../middlewares/authMiddleware', () => {
  const authenticate = (req: any, res: any): boolean => {
    const id = req.headers['x-test-user'];
    if (!id) {
      res.status(401).json({ success: false, type: 'UNAUTHORIZED', message: 'Unauthorized' });
      return false;
    }
    req.user = { id, role: req.headers['x-test-role'] ?? 'listener' };
    return true;
  };
  return {
    requireAuth: jest.fn((req: any, res: any, next: any) => {
      if (authenticate(req, res)) next();
    }),
    authArtistMiddleware: jest.fn((req: any, res: any, next: any) => {
      if (!authenticate(req, res)) return;
      if (!['artist', 'admin'].includes(req.user.role)) {
        return res.status(403).json({ success: false, type: 'FORBIDDEN', message: 'Forbidden' });
      }
      next();
    }),
  };
});

jest.mock('../../services/ReleaseService', () => {
  const mocks = {
    create: jest.fn(),
    findPaginated: jest.fn(),
    getById: jest.fn(),
    update: jest.fn(),
    publish: jest.fn(),
  };
  return {
    ReleaseService: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

jest.mock('../../services/PreSaveService', () => {
  const mocks = { preSave: jest.fn(), unPreSave: jest.fn(), getStatus: jest.fn() };
  return {
    PreSaveService: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

import ReleaseRoutes from '../ReleaseRoutes';

const releaseService = jest.requireMock('../../services/ReleaseService').__mocks;
const preSaveService = jest.requireMock('../../services/PreSaveService').__mocks;

const app = express();
app.use(express.json());
app.use('/api/releases', ReleaseRoutes);

const asArtist = { 'x-test-user': 'artist-1', 'x-test-role': 'artist' };
const asListener = { 'x-test-user': 'listener-1', 'x-test-role': 'listener' };

describe('ReleaseRoutes (#1105)', () => {
  const release = { id: 'rel-1', title: 'Debut', artistId: 'artist-1' };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('auth guards', () => {
    it.each([
      ['post', '/api/releases'],
      ['post', '/api/releases/rel-1/publish'],
      ['put', '/api/releases/rel-1'],
      ['post', '/api/releases/rel-1/presave'],
      ['delete', '/api/releases/rel-1/presave'],
      ['get', '/api/releases/rel-1/presave'],
    ] as const)('%s %s rejects unauthenticated requests with 401', async (method, url) => {
      const res = await request(app)[method](url).send({});

      expect(res.status).toBe(401);
      expect(Object.values(releaseService).every((fn: any) => fn.mock.calls.length === 0)).toBe(
        true,
      );
      expect(Object.values(preSaveService).every((fn: any) => fn.mock.calls.length === 0)).toBe(
        true,
      );
    });

    it.each([
      ['post', '/api/releases'],
      ['post', '/api/releases/rel-1/publish'],
      ['put', '/api/releases/rel-1'],
    ] as const)('%s %s rejects non-artist callers with 403', async (method, url) => {
      const res = await request(app)[method](url).set(asListener).send({});

      expect(res.status).toBe(403);
      expect(releaseService.create).not.toHaveBeenCalled();
      expect(releaseService.publish).not.toHaveBeenCalled();
      expect(releaseService.update).not.toHaveBeenCalled();
    });

    it.each([
      ['/api/releases', 'findPaginated'],
      ['/api/releases/rel-1', 'getById'],
    ])('GET %s is public', async (url, method) => {
      releaseService.findPaginated.mockResolvedValue({ data: [], pagination: {} });
      releaseService.getById.mockResolvedValue(release);

      const res = await request(app).get(url);

      expect(res.status).toBe(200);
      expect(releaseService[method]).toHaveBeenCalled();
    });
  });

  describe('POST /api/releases', () => {
    const body = { title: 'Debut', releaseDate: '2027-01-01', type: 'album' };

    it('creates a release owned by the authenticated artist', async () => {
      releaseService.create.mockResolvedValue(release);

      const res = await request(app).post('/api/releases').set(asArtist).send(body);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({ success: true, data: release });
      expect(releaseService.create).toHaveBeenCalledWith(
        expect.objectContaining({ ...body, artistId: 'artist-1' }),
      );
    });

    it('ignores a client-supplied artistId', async () => {
      releaseService.create.mockResolvedValue(release);

      await request(app)
        .post('/api/releases')
        .set(asArtist)
        .send({ ...body, artistId: 'someone-else' });

      expect(releaseService.create).toHaveBeenCalledWith(
        expect.objectContaining({ artistId: 'artist-1' }),
      );
    });

    it.each(['title', 'releaseDate', 'type'])('rejects a body missing %s', async (field) => {
      const partial: Record<string, string> = { ...body };
      delete partial[field];

      const res = await request(app).post('/api/releases').set(asArtist).send(partial);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(
        expect.objectContaining({ success: false, type: 'VALIDATION_FAILED' }),
      );
      expect(releaseService.create).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/releases', () => {
    it('passes pagination, artistId and status filters and caps limit at 100', async () => {
      releaseService.findPaginated.mockResolvedValue({
        data: [release],
        pagination: { page: 2, limit: 100, total: 1, totalPages: 1 },
      });

      const res = await request(app).get(
        '/api/releases?page=2&limit=500&artistId=artist-1&status=published',
      );

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([release]);
      expect(releaseService.findPaginated).toHaveBeenCalledWith(2, 100, 'artist-1', 'published');
    });

    it('falls back to defaults for non-numeric pagination', async () => {
      releaseService.findPaginated.mockResolvedValue({ data: [], pagination: {} });

      await request(app).get('/api/releases?page=abc&limit=xyz');

      expect(releaseService.findPaginated).toHaveBeenCalledWith(1, 20, undefined);
    });
  });

  describe('GET /api/releases/:id', () => {
    it('returns 404 when the release does not exist', async () => {
      releaseService.getById.mockRejectedValue(AppError.notFound('Release not found'));

      const res = await request(app).get('/api/releases/missing');

      expect(res.status).toBe(404);
      expect(releaseService.getById).toHaveBeenCalledWith('missing');
    });
  });

  describe('PUT /api/releases/:id', () => {
    it('updates the release on behalf of the authenticated artist', async () => {
      releaseService.update.mockResolvedValue({ ...release, title: 'Renamed' });

      const res = await request(app)
        .put('/api/releases/rel-1')
        .set(asArtist)
        .send({ title: 'Renamed' });

      expect(res.status).toBe(200);
      expect(res.body.data.title).toBe('Renamed');
      expect(releaseService.update).toHaveBeenCalledWith(
        'rel-1',
        'artist-1',
        expect.objectContaining({ title: 'Renamed' }),
      );
    });

    it('surfaces ownership errors from the service', async () => {
      releaseService.update.mockRejectedValue(AppError.authorization('Not your release'));

      const res = await request(app).put('/api/releases/rel-1').set(asArtist).send({});

      expect(res.status).toBe(403);
    });
  });

  describe('POST /api/releases/:id/publish', () => {
    it('publishes once even though the route is registered twice', async () => {
      releaseService.publish.mockResolvedValue({ release, fulfilled: 3, savesCreated: 3 });

      const res = await request(app).post('/api/releases/rel-1/publish').set(asArtist);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: release, fulfilled: 3, savesCreated: 3 });
      expect(releaseService.publish).toHaveBeenCalledTimes(1);
      expect(releaseService.publish).toHaveBeenCalledWith('rel-1', 'artist-1');
    });
  });

  describe('pre-save routes', () => {
    it('POST creates a pre-save for the authenticated user (201)', async () => {
      preSaveService.preSave.mockResolvedValue({ preSave: { id: 'ps-1' }, alreadyPreSaved: false });

      const res = await request(app).post('/api/releases/rel-1/presave').set(asListener);

      expect(res.status).toBe(201);
      expect(res.body).toEqual(
        expect.objectContaining({ success: true, isPreSaved: true, alreadyPreSaved: false }),
      );
      expect(preSaveService.preSave).toHaveBeenCalledWith('listener-1', 'rel-1');
    });

    it('POST is idempotent and returns 200 when already pre-saved', async () => {
      preSaveService.preSave.mockResolvedValue({ preSave: { id: 'ps-1' }, alreadyPreSaved: true });

      const res = await request(app).post('/api/releases/rel-1/presave').set(asListener);

      expect(res.status).toBe(200);
      expect(res.body.alreadyPreSaved).toBe(true);
    });

    it('DELETE cancels the pre-save', async () => {
      preSaveService.unPreSave.mockResolvedValue(undefined);

      const res = await request(app).delete('/api/releases/rel-1/presave').set(asListener);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, isPreSaved: false });
      expect(preSaveService.unPreSave).toHaveBeenCalledWith('listener-1', 'rel-1');
    });

    it('GET returns the pre-save status', async () => {
      preSaveService.getStatus.mockResolvedValue({ isPreSaved: true, total: 7 });

      const res = await request(app).get('/api/releases/rel-1/presave').set(asListener);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ isPreSaved: true, total: 7 });
      expect(preSaveService.getStatus).toHaveBeenCalledWith('listener-1', 'rel-1');
    });

    it('POST returns 404 when the release does not exist', async () => {
      preSaveService.preSave.mockRejectedValue(AppError.notFound('Release not found'));

      const res = await request(app).post('/api/releases/missing/presave').set(asListener);

      expect(res.status).toBe(404);
    });
  });
});
