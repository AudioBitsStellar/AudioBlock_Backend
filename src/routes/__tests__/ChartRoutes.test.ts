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

jest.mock('../../services/ChartService', () => {
  const getTrending = jest.fn();
  return {
    ChartService: jest.fn().mockImplementation(() => ({ getTrending })),
    __mocks: { getTrending },
  };
});

import ChartRoutes from '../ChartRoutes';

const { getTrending: mockGetTrending } = jest.requireMock('../../services/ChartService').__mocks;

const app = express();
app.use('/api/charts', ChartRoutes);

describe('ChartRoutes (#1104)', () => {
  const trending = [{ songId: 'song-1', score: 42 }];

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetTrending.mockResolvedValue(trending);
  });

  describe('GET /api/charts/trending', () => {
    it('is public and defaults to a 7d window with limit 20', async () => {
      const res = await request(app).get('/api/charts/trending');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, window: '7d', genre: null, data: trending });
      expect(mockGetTrending).toHaveBeenCalledWith('7d', undefined, 20);
    });

    it('forwards window and genre query params to the service', async () => {
      const res = await request(app).get('/api/charts/trending?window=24h&genre=afrobeats');

      expect(res.status).toBe(200);
      expect(res.body.window).toBe('24h');
      expect(res.body.genre).toBe('afrobeats');
      expect(mockGetTrending).toHaveBeenCalledWith('24h', 'afrobeats', 20);
    });

    it('caps limit at 100', async () => {
      await request(app).get('/api/charts/trending?limit=500');

      expect(mockGetTrending).toHaveBeenCalledWith('7d', undefined, 100);
    });

    it.each(['1h', '365d', 'weekly'])('rejects an unsupported window: %s', async (window) => {
      const res = await request(app).get(`/api/charts/trending?window=${window}`);

      expect(res.status).toBe(400);
      expect(res.body).toEqual(
        expect.objectContaining({ success: false, type: 'VALIDATION_FAILED' }),
      );
      expect(mockGetTrending).not.toHaveBeenCalled();
    });

    it('maps service failures through the shared error handler', async () => {
      mockGetTrending.mockRejectedValue(AppError.database('db down'));

      const res = await request(app).get('/api/charts/trending');

      expect(res.status).toBe(500);
      expect(res.body).toEqual(expect.objectContaining({ success: false, type: 'DATABASE_ERROR' }));
    });
  });

  describe('ETag caching', () => {
    it('sets public cache headers on a successful response', async () => {
      const res = await request(app).get('/api/charts/trending');

      expect(res.headers.etag).toBeDefined();
      expect(res.headers['cache-control']).toContain('public');
      expect(res.headers['cache-control']).toContain('max-age=60');
    });

    it('returns 304 with no body when If-None-Match matches', async () => {
      const first = await request(app).get('/api/charts/trending');

      const res = await request(app)
        .get('/api/charts/trending')
        .set('If-None-Match', first.headers.etag);

      expect(res.status).toBe(304);
      expect(res.text).toBeFalsy();
    });

    it('does not mark validation errors as publicly cacheable', async () => {
      const res = await request(app).get('/api/charts/trending?window=bogus');

      expect(res.status).toBe(400);
      expect(res.headers['cache-control'] ?? '').not.toContain('public');
    });
  });

  it('does not expose other chart paths', async () => {
    const res = await request(app).get('/api/charts/top');

    expect(res.status).toBe(404);
    expect(mockGetTrending).not.toHaveBeenCalled();
  });
});
