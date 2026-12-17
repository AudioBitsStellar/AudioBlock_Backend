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

jest.mock('../../services/TagService', () => {
  const listAllGroupedByCategory = jest.fn();
  const getSongsByTagSlug = jest.fn();
  const addTagsToSong = jest.fn();
  return {
    TagService: jest.fn().mockImplementation(() => ({
      listAllGroupedByCategory,
      getSongsByTagSlug,
      addTagsToSong,
    })),
    __mocks: { listAllGroupedByCategory, getSongsByTagSlug, addTagsToSong },
  };
});

import TagRoutes from '../TagRoutes';

const {
  listAllGroupedByCategory: mockListAll,
  getSongsByTagSlug: mockGetSongsByTagSlug,
  addTagsToSong: mockAddTagsToSong,
} = jest.requireMock('../../services/TagService').__mocks;

const app = express();
app.use(express.json());
app.use('/api/tags', TagRoutes);

describe('TagRoutes (#1106)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /api/tags', () => {
    it('is public and returns tags grouped by category', async () => {
      const grouped = { mood: [{ slug: 'chill', name: 'Chill' }] };
      mockListAll.mockResolvedValue(grouped);

      const res = await request(app).get('/api/tags');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: grouped });
      expect(mockListAll).toHaveBeenCalledTimes(1);
    });

    it('maps service failures through the shared error handler', async () => {
      mockListAll.mockRejectedValue(AppError.database('db down'));

      const res = await request(app).get('/api/tags');

      expect(res.status).toBe(500);
      expect(res.body).toEqual(expect.objectContaining({ success: false, type: 'DATABASE_ERROR' }));
    });
  });

  describe('GET /api/tags/:slug/songs', () => {
    it('passes the slug param to the service', async () => {
      mockGetSongsByTagSlug.mockResolvedValue([{ id: 'song-1' }]);

      const res = await request(app).get('/api/tags/lo-fi/songs');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: [{ id: 'song-1' }] });
      expect(mockGetSongsByTagSlug).toHaveBeenCalledWith('lo-fi');
    });

    it('decodes URL-encoded slugs before handing them to the service', async () => {
      mockGetSongsByTagSlug.mockResolvedValue([]);

      const res = await request(app).get('/api/tags/hip%20hop/songs');

      expect(res.status).toBe(200);
      expect(mockGetSongsByTagSlug).toHaveBeenCalledWith('hip hop');
    });

    it('returns 404 when the tag does not exist', async () => {
      mockGetSongsByTagSlug.mockRejectedValue(AppError.notFound('Tag not found'));

      const res = await request(app).get('/api/tags/missing/songs');

      expect(res.status).toBe(404);
      expect(res.body).toEqual(
        expect.objectContaining({ success: false, type: 'NOT_FOUND', message: 'Tag not found' }),
      );
    });
  });

  describe('unexposed surface', () => {
    it('does not expose write routes on the tag router', async () => {
      const res = await request(app)
        .post('/api/tags')
        .send({ tags: ['chill'] });

      expect(res.status).toBe(404);
      expect(mockAddTagsToSong).not.toHaveBeenCalled();
    });

    it('does not match /:slug without the /songs suffix', async () => {
      const res = await request(app).get('/api/tags/lo-fi');

      expect(res.status).toBe(404);
      expect(mockGetSongsByTagSlug).not.toHaveBeenCalled();
    });
  });
});
