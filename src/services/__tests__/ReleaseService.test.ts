import 'reflect-metadata';

const mockFulfillForRelease = jest.fn();
const mockDataSource = { getRepository: jest.fn() };

jest.mock('../../config/db', () => ({ __esModule: true, default: mockDataSource }));
jest.mock('../PreSaveService', () => ({
  isReleasePublished: (releaseDate: Date) => releaseDate.getTime() <= Date.now(),
  PreSaveService: jest.fn().mockImplementation(() => ({
    fulfillForRelease: (...args: unknown[]) => mockFulfillForRelease(...args),
  })),
}));

import { Release, ReleaseStatus, ReleaseType } from '../../entities/Release';
import { ReleaseTrack } from '../../entities/ReleaseTrack';
import { Song } from '../../entities/Song';
import { AppError } from '../../errors/AppError';
import { ReleaseService, type CreateReleaseInput } from '../ReleaseService';

const releaseRepo = {
  create: jest.fn((value: unknown) => value),
  save: jest.fn(),
  findOneBy: jest.fn(),
  findAndCount: jest.fn(),
};
const trackRepo = {
  create: jest.fn((value: unknown) => value),
  save: jest.fn(),
  find: jest.fn(),
};
const songRepo = { findBy: jest.fn() };
const NOW = new Date('2026-12-20T12:00:00.000Z');

mockDataSource.getRepository.mockImplementation((entity: unknown) => {
  if (entity === Release) return releaseRepo;
  if (entity === ReleaseTrack) return trackRepo;
  if (entity === Song) return songRepo;
  throw new Error('Unexpected repository');
});

function release(overrides: Partial<Release> = {}): Release {
  return {
    id: 'release-1',
    artistId: 'artist-1',
    title: 'Release title',
    releaseDate: new Date('2026-12-21T12:00:00.000Z'),
    type: ReleaseType.ALBUM,
    status: ReleaseStatus.DRAFT,
    scheduledAt: null,
    publishedAt: null,
    ...overrides,
  } as Release;
}

function createInput(overrides: Partial<CreateReleaseInput> = {}): CreateReleaseInput {
  return {
    title: 'Release title',
    artistId: 'artist-1',
    releaseDate: '2026-12-21T12:00:00.000Z',
    type: ReleaseType.ALBUM,
    songIds: ['song-1', 'song-2'],
    ...overrides,
  };
}

describe('ReleaseService schedule resolution on create (#1063)', () => {
  let service: ReleaseService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    service = new ReleaseService();
  });

  afterEach(() => jest.useRealTimers());

  it('schedules a future release without publishing it', () => {
    const scheduledAt = new Date('2026-12-21T12:00:00.000Z');

    expect((service as any).resolveScheduleOnCreate({ scheduledAt })).toEqual({
      status: ReleaseStatus.SCHEDULED,
      scheduledAt,
      publishedAt: null,
    });
  });

  it('publishes a past schedule immediately and treats the exact current time as due', () => {
    expect((service as any).resolveScheduleOnCreate({ scheduledAt: NOW })).toEqual({
      status: ReleaseStatus.PUBLISHED,
      scheduledAt: null,
      publishedAt: NOW,
    });
  });

  it('preserves an explicit draft when no schedule is supplied', () => {
    expect((service as any).resolveScheduleOnCreate({ status: ReleaseStatus.DRAFT })).toEqual({
      status: ReleaseStatus.DRAFT,
      scheduledAt: null,
      publishedAt: null,
    });
  });

  it('rejects an invalid scheduledAt value', () => {
    expect(() =>
      (service as any).resolveScheduleOnCreate({ scheduledAt: 'not-a-date' }),
    ).toThrow('Invalid scheduledAt date format');
  });
});

describe('ReleaseService.create (#1063)', () => {
  let service: ReleaseService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new ReleaseService();
    releaseRepo.create.mockImplementation((value: unknown) => value);
    trackRepo.create.mockImplementation((value: unknown) => value);
  });

  it('creates a release and ordered track records, then returns its hydrated tracks', async () => {
    const songs = [{ id: 'song-1' }, { id: 'song-2' }];
    const savedRelease = release();
    const tracks = [
      { releaseId: 'release-1', songId: 'song-1', trackNumber: 1 },
      { releaseId: 'release-1', songId: 'song-2', trackNumber: 2 },
    ];
    songRepo.findBy.mockResolvedValueOnce(songs).mockResolvedValueOnce(songs);
    releaseRepo.create.mockReturnValue(savedRelease);
    releaseRepo.save.mockResolvedValue(savedRelease);
    releaseRepo.findOneBy.mockResolvedValue(savedRelease);
    trackRepo.save.mockResolvedValue(tracks);
    trackRepo.find.mockResolvedValue(tracks);

    const result = await service.create(createInput({ status: ReleaseStatus.DRAFT }));

    expect(releaseRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: ReleaseStatus.DRAFT, scheduledAt: null, publishedAt: null }),
    );
    expect(trackRepo.save).toHaveBeenCalledWith(tracks);
    expect(result.tracks).toEqual([
      { trackNumber: 1, song: songs[0] },
      { trackNumber: 2, song: songs[1] },
    ]);
  });

  it('rejects an unsupported type and an empty song list before database lookups', async () => {
    await expect(service.create(createInput({ type: 'invalid' as ReleaseType }))).rejects.toThrow(
      AppError,
    );
    await expect(service.create(createInput({ songIds: [] }))).rejects.toThrow(AppError);
    expect(songRepo.findBy).not.toHaveBeenCalled();
  });

  it('rejects references to songs that do not all exist', async () => {
    songRepo.findBy.mockResolvedValue([{ id: 'song-1' }]);

    await expect(service.create(createInput())).rejects.toThrow('One or more songIds do not exist');
    expect(releaseRepo.save).not.toHaveBeenCalled();
    expect(trackRepo.save).not.toHaveBeenCalled();
  });

  it('propagates repository failures without creating a release', async () => {
    const databaseError = new Error('song lookup failed');
    songRepo.findBy.mockRejectedValue(databaseError);

    await expect(service.create(createInput())).rejects.toBe(databaseError);
    expect(releaseRepo.save).not.toHaveBeenCalled();
  });

  it('rejects an invalid schedule before persisting the release', async () => {
    songRepo.findBy.mockResolvedValue([{ id: 'song-1' }, { id: 'song-2' }]);

    await expect(
      service.create(createInput({ scheduledAt: 'not-a-date' })),
    ).rejects.toThrow('Invalid scheduledAt date format');
    expect(releaseRepo.save).not.toHaveBeenCalled();
  });
});

describe('ReleaseService.publish (#1063)', () => {
  let service: ReleaseService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new ReleaseService();
    mockFulfillForRelease.mockResolvedValue({ fulfilled: 1, savesCreated: 1 });
  });

  function mockHydration(record: Release) {
    releaseRepo.findOneBy.mockResolvedValue(record);
    trackRepo.find.mockResolvedValue([]);
    songRepo.findBy.mockResolvedValue([]);
  }

  it('publishes an upcoming release, fulfills pre-saves, and returns the hydrated release', async () => {
    const record = release();
    mockHydration(record);
    releaseRepo.save.mockImplementation(async (value: Release) => value);

    const result = await service.publish('release-1', 'artist-1');

    expect(record.releaseDate.getTime()).toBeLessThanOrEqual(Date.now());
    expect(releaseRepo.save).toHaveBeenCalledWith(record);
    expect(mockFulfillForRelease).toHaveBeenCalledWith('release-1');
    expect(result).toEqual({
      release: expect.objectContaining({ id: 'release-1', tracks: [] }),
      fulfilled: 1,
      savesCreated: 1,
    });
  });

  it('does not save the date again when the release is already published', async () => {
    const record = release({ releaseDate: new Date('2026-12-19T12:00:00.000Z') });
    mockHydration(record);

    await service.publish('release-1', 'artist-1');

    expect(releaseRepo.save).not.toHaveBeenCalled();
    expect(mockFulfillForRelease).toHaveBeenCalledWith('release-1');
  });

  it('rejects a missing release and a request from a non-owner', async () => {
    releaseRepo.findOneBy.mockResolvedValue(null);
    await expect(service.publish('missing', 'artist-1')).rejects.toThrow('Release not found');

    releaseRepo.findOneBy.mockResolvedValue(release());
    await expect(service.publish('release-1', 'other-artist')).rejects.toThrow(
      'Only the release owner can publish this release',
    );
    expect(mockFulfillForRelease).not.toHaveBeenCalled();
  });

  it('propagates failures from persisting the publish date', async () => {
    const record = release();
    mockHydration(record);
    const databaseError = new Error('save failed');
    releaseRepo.save.mockRejectedValue(databaseError);

    await expect(service.publish('release-1', 'artist-1')).rejects.toBe(databaseError);
    expect(mockFulfillForRelease).not.toHaveBeenCalled();
  });

  it('propagates pre-save fulfillment errors after publishing', async () => {
    const record = release();
    mockHydration(record);
    releaseRepo.save.mockImplementation(async (value: Release) => value);
    const fulfillmentError = new Error('fulfillment failed');
    mockFulfillForRelease.mockRejectedValue(fulfillmentError);

    await expect(service.publish('release-1', 'artist-1')).rejects.toBe(fulfillmentError);
  });
});

describe('ReleaseService.findPaginated (#1063)', () => {
  let service: ReleaseService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new ReleaseService();
  });

  it('applies filters, ordering and offsets and returns pagination metadata', async () => {
    const items = [release()];
    releaseRepo.findAndCount.mockResolvedValue([items, 11]);

    await expect(
      service.findPaginated(2, 5, 'artist-1', ReleaseStatus.PUBLISHED),
    ).resolves.toEqual({
      data: items,
      pagination: { page: 2, limit: 5, total: 11, totalPages: 3 },
    });
    expect(releaseRepo.findAndCount).toHaveBeenCalledWith({
      where: { artistId: 'artist-1', status: ReleaseStatus.PUBLISHED },
      order: { releaseDate: 'DESC' },
      skip: 5,
      take: 5,
    });
  });

  it('supports default arguments and empty result pages without filters', async () => {
    releaseRepo.findAndCount.mockResolvedValue([[], 0]);

    await expect(service.findPaginated()).resolves.toEqual({
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
    expect(releaseRepo.findAndCount).toHaveBeenCalledWith({
      where: {},
      order: { releaseDate: 'DESC' },
      skip: 0,
      take: 20,
    });
  });

  it('propagates query errors', async () => {
    const databaseError = new Error('pagination query failed');
    releaseRepo.findAndCount.mockRejectedValue(databaseError);

    await expect(service.findPaginated()).rejects.toBe(databaseError);
  });
});
