import 'reflect-metadata';

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));
jest.mock('../ActivityService', () => ({
  ActivityService: jest.fn().mockImplementation(() => ({})),
}));

import { In } from 'typeorm';
import AppDataSource from '../../config/db';
import { SaveService } from '../SaveService';
import { UserSave, DEFAULT_SAVE_COLLECTION } from '../../entities/UserSave';
import { Song } from '../../entities/Song';
import { AppError } from '../../errors/AppError';

const USER = '11111111-1111-4111-8111-111111111111';
const SONG = '22222222-2222-4222-8222-222222222222';
const SONG_2 = '33333333-3333-4333-8333-333333333333';

const mockQueryBuilder = {
  select: jest.fn().mockReturnThis(),
  addSelect: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  groupBy: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  getRawMany: jest.fn(),
};

const mockSaveRepo = {
  findOne: jest.fn(),
  find: jest.fn(),
  findAndCount: jest.fn(),
  count: jest.fn(),
  create: jest.fn((s: Partial<UserSave>) => ({ ...s }) as UserSave),
  save: jest.fn(),
  remove: jest.fn(),
  createQueryBuilder: jest.fn(() => mockQueryBuilder),
};

const mockSongRepo = {
  findOne: jest.fn(),
};

function makeSave(overrides: Partial<UserSave> = {}): UserSave {
  return {
    id: 'save-1',
    userId: USER,
    songId: SONG,
    collection: DEFAULT_SAVE_COLLECTION,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  } as UserSave;
}

let service: SaveService;

beforeEach(() => {
  jest.clearAllMocks();
  (AppDataSource.getRepository as jest.Mock).mockImplementation((entity: unknown) => {
    if (entity === UserSave) return mockSaveRepo;
    if (entity === Song) return mockSongRepo;
    throw new Error('unexpected repository');
  });
  mockSongRepo.findOne.mockResolvedValue({ id: SONG } as Song);
  mockSaveRepo.findOne.mockResolvedValue(null);
  mockSaveRepo.save.mockImplementation(async (s: UserSave) => ({ ...s, id: 'new-save' }));
  service = new SaveService();
});

const expectValidation = async (p: Promise<unknown>, message: string | RegExp) => {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await expect(p).rejects.toMatchObject({ statusCode: 400 });
  await expect(p).rejects.toThrow(message);
};

describe('SaveService.saveSong', () => {
  it('saves to the default collection and reports a fresh save', async () => {
    const result = await service.saveSong(USER, SONG);

    expect(mockSongRepo.findOne).toHaveBeenCalledWith({ where: { id: SONG } });
    expect(mockSaveRepo.create).toHaveBeenCalledWith({
      userId: USER,
      songId: SONG,
      collection: 'Favorites',
    });
    expect(result).toEqual({
      save: { userId: USER, songId: SONG, collection: 'Favorites', id: 'new-save' },
      alreadySaved: false,
    });
  });

  it('trims a custom collection name', async () => {
    await service.saveSong(USER, SONG, '  Road Trip  ');

    expect(mockSaveRepo.findOne).toHaveBeenCalledWith({
      where: { userId: USER, songId: SONG, collection: 'Road Trip' },
    });
  });

  it.each([['   '], ['']])('falls back to the default for a blank collection %p', async (name) => {
    await service.saveSong(USER, SONG, name);

    expect(mockSaveRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ collection: DEFAULT_SAVE_COLLECTION }),
    );
  });

  it('is idempotent: returns the existing save without writing', async () => {
    const existing = makeSave();
    mockSaveRepo.findOne.mockResolvedValue(existing);

    await expect(service.saveSong(USER, SONG)).resolves.toEqual({
      save: existing,
      alreadySaved: true,
    });
    expect(mockSaveRepo.save).not.toHaveBeenCalled();
  });

  it('treats a unique-constraint race as already saved', async () => {
    const raced = makeSave({ id: 'other-request' });
    mockSaveRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(raced);
    mockSaveRepo.save.mockRejectedValue(new Error('duplicate key'));

    await expect(service.saveSong(USER, SONG)).resolves.toEqual({
      save: raced,
      alreadySaved: true,
    });
  });

  it('rethrows a save error when no row was written by another request', async () => {
    mockSaveRepo.save.mockRejectedValue(new Error('connection lost'));

    await expect(service.saveSong(USER, SONG)).rejects.toThrow('connection lost');
    expect(mockSaveRepo.findOne).toHaveBeenCalledTimes(2);
  });

  it('rejects an unknown song with a 404', async () => {
    mockSongRepo.findOne.mockResolvedValue(null);

    await expect(service.saveSong(USER, SONG)).rejects.toMatchObject({
      statusCode: 404,
      message: 'Song not found',
    });
    expect(mockSaveRepo.create).not.toHaveBeenCalled();
  });

  it('rejects invalid ids before touching the database', async () => {
    await expectValidation(service.saveSong('not-a-uuid', SONG), 'userId must be a valid UUID');
    await expectValidation(service.saveSong(USER, ''), 'songId is required');
    expect(mockSongRepo.findOne).not.toHaveBeenCalled();
  });

  it('rejects a collection name over 100 characters', async () => {
    await expect(service.saveSong(USER, SONG, 'x'.repeat(101))).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(mockSongRepo.findOne).not.toHaveBeenCalled();
  });

  it('accepts a collection name of exactly 100 characters', async () => {
    const name = 'x'.repeat(100);

    await service.saveSong(USER, SONG, name);

    expect(mockSaveRepo.create).toHaveBeenCalledWith(expect.objectContaining({ collection: name }));
  });
});

describe('SaveService.unsaveSong', () => {
  it('removes the song from every collection when none is given', async () => {
    const saves = [makeSave(), makeSave({ id: 'save-2', collection: 'Gym' })];
    mockSaveRepo.find.mockResolvedValue(saves);

    await expect(service.unsaveSong(USER, SONG)).resolves.toBe(2);

    expect(mockSaveRepo.find).toHaveBeenCalledWith({ where: { userId: USER, songId: SONG } });
    expect(mockSaveRepo.remove).toHaveBeenCalledWith(saves);
  });

  it('scopes removal to a trimmed collection when one is given', async () => {
    mockSaveRepo.find.mockResolvedValue([makeSave({ collection: 'Gym' })]);

    await expect(service.unsaveSong(USER, SONG, ' Gym ')).resolves.toBe(1);

    expect(mockSaveRepo.find).toHaveBeenCalledWith({
      where: { userId: USER, songId: SONG, collection: 'Gym' },
    });
  });

  it('treats an empty collection as "all collections"', async () => {
    mockSaveRepo.find.mockResolvedValue([makeSave()]);

    await service.unsaveSong(USER, SONG, '');

    expect(mockSaveRepo.find).toHaveBeenCalledWith({ where: { userId: USER, songId: SONG } });
  });

  it('returns a 404 when the song is not saved', async () => {
    mockSaveRepo.find.mockResolvedValue([]);

    await expect(service.unsaveSong(USER, SONG)).rejects.toMatchObject({
      statusCode: 404,
      message: 'Song is not saved in your library',
    });
    expect(mockSaveRepo.remove).not.toHaveBeenCalled();
  });

  it('rejects invalid ids', async () => {
    await expectValidation(service.unsaveSong(USER, 'bad'), 'songId must be a valid UUID');
    expect(mockSaveRepo.find).not.toHaveBeenCalled();
  });

  it('propagates a remove failure', async () => {
    mockSaveRepo.find.mockResolvedValue([makeSave()]);
    mockSaveRepo.remove.mockRejectedValue(new Error('locked'));

    await expect(service.unsaveSong(USER, SONG)).rejects.toThrow('locked');
  });
});

describe('SaveService.getUserLibrary', () => {
  it('pages newest first with the song relation and maps to views', async () => {
    const song = {
      id: SONG,
      title: 'Tune',
      coverArtPath: 'cover.png',
      duration: 180,
      artistId: 'artist-1',
      genre: 'should-not-leak',
    } as unknown as Song;
    mockSaveRepo.findAndCount.mockResolvedValue([[makeSave({ song })], 41]);

    const library = await service.getUserLibrary(USER, 2, 20);

    expect(mockSaveRepo.findAndCount).toHaveBeenCalledWith({
      where: { userId: USER },
      relations: ['song'],
      order: { createdAt: 'DESC' },
      skip: 20,
      take: 20,
    });
    expect(library).toEqual({
      saves: [
        {
          saveId: 'save-1',
          collection: 'Favorites',
          savedAt: new Date('2026-12-01T00:00:00Z'),
          song: {
            id: SONG,
            title: 'Tune',
            coverArtPath: 'cover.png',
            duration: 180,
            artistId: 'artist-1',
          },
        },
      ],
      total: 41,
      page: 2,
      limit: 20,
      totalPages: 3,
    });
  });

  it('maps a save whose song was deleted to song: null', async () => {
    mockSaveRepo.findAndCount.mockResolvedValue([[makeSave({ song: undefined })], 1]);

    const library = await service.getUserLibrary(USER);

    expect(library.saves[0].song).toBeNull();
  });

  it('filters by a trimmed collection', async () => {
    mockSaveRepo.findAndCount.mockResolvedValue([[], 0]);

    await service.getUserLibrary(USER, 1, 20, ' Gym ');

    expect(mockSaveRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: USER, collection: 'Gym' } }),
    );
  });

  it.each([
    ['defaults', undefined, undefined, 1, 20],
    ['page below 1', 0, 10, 1, 10],
    ['negative page', -5, 10, 1, 10],
    ['fractional page and limit', 2.9, 10.7, 2, 10],
    ['limit above the cap', 1, 500, 1, 100],
    ['limit 0 uses the default', 1, 0, 1, 20],
    ['NaN inputs', NaN, NaN, 1, 20],
  ])('clamps pagination: %s', async (_label, page, limit, expectedPage, expectedLimit) => {
    mockSaveRepo.findAndCount.mockResolvedValue([[], 0]);

    const library = await service.getUserLibrary(
      USER,
      page as number | undefined,
      limit as number | undefined,
    );

    expect(library.page).toBe(expectedPage);
    expect(library.limit).toBe(expectedLimit);
    expect(mockSaveRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: (expectedPage - 1) * expectedLimit,
        take: expectedLimit,
      }),
    );
  });

  it('reports zero pages for an empty library', async () => {
    mockSaveRepo.findAndCount.mockResolvedValue([[], 0]);

    await expect(service.getUserLibrary(USER)).resolves.toMatchObject({ total: 0, totalPages: 0 });
  });

  it('rejects an invalid userId', async () => {
    await expectValidation(service.getUserLibrary('nope'), 'userId must be a valid UUID');
  });

  it('propagates repository errors', async () => {
    mockSaveRepo.findAndCount.mockRejectedValue(new Error('timeout'));

    await expect(service.getUserLibrary(USER)).rejects.toThrow('timeout');
  });
});

describe('SaveService.getUserCollections', () => {
  it('groups by collection, largest first, and converts counts to numbers', async () => {
    mockQueryBuilder.getRawMany.mockResolvedValue([
      { collection: 'Favorites', count: '12' },
      { collection: 'Gym', count: '3' },
    ]);

    await expect(service.getUserCollections(USER)).resolves.toEqual([
      { collection: 'Favorites', count: 12 },
      { collection: 'Gym', count: 3 },
    ]);

    expect(mockSaveRepo.createQueryBuilder).toHaveBeenCalledWith('save');
    expect(mockQueryBuilder.where).toHaveBeenCalledWith('save.userId = :userId', { userId: USER });
    expect(mockQueryBuilder.groupBy).toHaveBeenCalledWith('save.collection');
    expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith('COUNT(save.id)', 'DESC');
  });

  it('returns an empty list for an empty library', async () => {
    mockQueryBuilder.getRawMany.mockResolvedValue([]);

    await expect(service.getUserCollections(USER)).resolves.toEqual([]);
  });

  it('rejects an invalid userId before querying', async () => {
    await expectValidation(service.getUserCollections(''), 'userId is required');
    expect(mockSaveRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('propagates query errors', async () => {
    mockQueryBuilder.getRawMany.mockRejectedValue(new Error('bad sql'));

    await expect(service.getUserCollections(USER)).rejects.toThrow('bad sql');
  });
});

describe('SaveService.hasUserSaved', () => {
  it.each([
    [0, false],
    [1, true],
    [3, true],
  ])('returns %p -> %p', async (count, expected) => {
    mockSaveRepo.count.mockResolvedValue(count);

    await expect(service.hasUserSaved(USER, SONG)).resolves.toBe(expected);
    expect(mockSaveRepo.count).toHaveBeenCalledWith({ where: { userId: USER, songId: SONG } });
  });

  it('rejects invalid ids', async () => {
    await expectValidation(service.hasUserSaved(USER, 'x'), 'songId must be a valid UUID');
  });
});

describe('SaveService.getSavedSongIds', () => {
  it('resolves saved state for many songs in one query', async () => {
    mockSaveRepo.find.mockResolvedValue([{ songId: SONG }, { songId: SONG }] as UserSave[]);

    const ids = await service.getSavedSongIds(USER, [SONG, SONG_2]);

    expect(mockSaveRepo.find).toHaveBeenCalledWith({
      where: { userId: USER, songId: In([SONG, SONG_2]) },
      select: ['songId'],
    });
    expect(ids).toEqual(new Set([SONG]));
  });

  it('short-circuits an empty list without validating or querying', async () => {
    await expect(service.getSavedSongIds('not-validated', [])).resolves.toEqual(new Set());
    expect(mockSaveRepo.find).not.toHaveBeenCalled();
  });

  it('rejects an invalid userId when songs are given', async () => {
    await expectValidation(service.getSavedSongIds('bad', [SONG]), 'userId must be a valid UUID');
  });
});
