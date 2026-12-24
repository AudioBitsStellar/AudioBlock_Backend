import express from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../services/EmbedService', () => {
  const mocks = { getSongEmbed: jest.fn(), getAlbumEmbed: jest.fn() };
  return {
    EmbedService: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

import embedRoutes from '../embedRoutes';

const embedService = jest.requireMock('../../services/EmbedService').__mocks;

const app = express();
app.use('/api/embed', embedRoutes);

const withStatus = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

describe('embedRoutes (#1121)', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('GET /song/:id', () => {
    it('is public: serves an unauthenticated request via the service', async () => {
      embedService.getSongEmbed.mockResolvedValue({ id: 'song-1', title: 'Track' });

      const res = await request(app).get('/api/embed/song/song-1');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: { id: 'song-1', title: 'Track' } });
      expect(embedService.getSongEmbed).toHaveBeenCalledWith('song-1', expect.any(String));
    });

    it('returns 404 when the song does not exist', async () => {
      embedService.getSongEmbed.mockRejectedValue(withStatus(404, 'Song not found'));

      const res = await request(app).get('/api/embed/song/missing');

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, message: 'Song not found' });
    });

    it('returns 429 when the per-IP embed limit is exceeded', async () => {
      embedService.getSongEmbed.mockRejectedValue(withStatus(429, 'rate limited'));

      const res = await request(app).get('/api/embed/song/song-1');

      expect(res.status).toBe(429);
      expect(res.body.message).toBe('Too many requests');
    });

    it('answers 500 for unexpected failures', async () => {
      embedService.getSongEmbed.mockRejectedValue({ code: 'ECONNRESET' });

      const res = await request(app).get('/api/embed/song/song-1');

      expect(res.status).toBe(500);
    });
  });

  describe('GET /album/:id', () => {
    it('is public: serves an unauthenticated request via the service', async () => {
      embedService.getAlbumEmbed.mockResolvedValue({ id: 'album-1', tracks: [] });

      const res = await request(app).get('/api/embed/album/album-1');

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ id: 'album-1', tracks: [] });
      expect(embedService.getAlbumEmbed).toHaveBeenCalledWith('album-1', expect.any(String));
      expect(embedService.getSongEmbed).not.toHaveBeenCalled();
    });

    it('returns 404 when the album does not exist', async () => {
      embedService.getAlbumEmbed.mockRejectedValue(withStatus(404, 'Album not found'));

      const res = await request(app).get('/api/embed/album/missing');

      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Album not found');
    });
  });

  describe('unmatched paths', () => {
    it.each(['/api/embed/song', '/api/embed/album', '/api/embed/playlist/p-1'])(
      'GET %s is not routed to a controller',
      async (url) => {
        const res = await request(app).get(url);

        expect(res.status).toBe(404);
        expect(embedService.getSongEmbed).not.toHaveBeenCalled();
        expect(embedService.getAlbumEmbed).not.toHaveBeenCalled();
      },
    );

    it('only exposes GET', async () => {
      const res = await request(app).post('/api/embed/song/song-1');

      expect(res.status).toBe(404);
      expect(embedService.getSongEmbed).not.toHaveBeenCalled();
    });
  });
});
