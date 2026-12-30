jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import AppDataSource from '../../config/db';
import { AppError } from '../../errors/AppError';
import { BatchCatalogService } from '../BatchCatalogService';

describe('BatchCatalogService', () => {
  let songRepo: { find: jest.Mock; save: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    songRepo = { find: jest.fn(), save: jest.fn() };
    (AppDataSource.getRepository as jest.Mock).mockReturnValue(songRepo);
  });

  it('bulk updates unique songs and reports success counts', async () => {
    songRepo.find.mockResolvedValue([
      { id: 'song-1', genre: 'old' },
      { id: 'song-2', genre: 'old' },
    ]);
    songRepo.save.mockImplementation(async (song: { genre: string }) => song);

    const service = new BatchCatalogService();
    const response = await service.bulkGenreUpdate([' song-1 ', 'song-2', 'song-1'], ' Rock ');

    expect(songRepo.find).toHaveBeenCalledTimes(1);
    expect(songRepo.save).toHaveBeenCalledTimes(2);
    expect(response).toMatchObject({
      operation: 'bulkGenreUpdate',
      requested: 2,
      succeeded: 2,
      failed: 0,
    });
    expect(response.results).toEqual([
      { songId: 'song-1', status: 200, body: { success: true, genre: 'Rock', songId: 'song-1' } },
      { songId: 'song-2', status: 200, body: { success: true, genre: 'Rock', songId: 'song-2' } },
    ]);
  });

  it('validates and normalizes ids and genres', () => {
    const service = new BatchCatalogService();
    const internals = service as unknown as {
      parseSongIds(raw: unknown): string[];
      parseGenre(raw: unknown): string;
    };

    expect(internals.parseSongIds([' a ', 'a', ' b '])).toEqual(['a', 'b']);
    expect(internals.parseGenre(' Ambient ')).toBe('Ambient');

    expect(() => internals.parseSongIds([])).toThrow(AppError);
    try {
      internals.parseSongIds([]);
    } catch (error) {
      expect((error as AppError).code).toBe('INVALID_SONG_IDS');
    }
  });

  it('reports save failures and converts item results to response items', async () => {
    songRepo.find.mockResolvedValue([{ id: 'song-1', genre: 'old' }]);
    songRepo.save.mockRejectedValue(new Error('database unavailable'));

    const service = new BatchCatalogService();
    const response = await service.bulkGenreUpdate(['song-1'], 'Jazz');

    expect(response.succeeded).toBe(0);
    expect(response.failed).toBe(1);
    expect(response.results[0]).toMatchObject({
      songId: 'song-1',
      status: 500,
      body: { error: { code: 'GENRE_UPDATE_FAILED', message: 'database unavailable' } },
    });
    expect(service.toResponseItems(response.results)).toEqual([
      {
        status: 500,
        body: {
          error: { code: 'GENRE_UPDATE_FAILED', message: 'database unavailable' },
          songId: 'song-1',
        },
      },
    ]);
  });
});
