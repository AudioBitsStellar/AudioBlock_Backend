import 'reflect-metadata';

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

import AppDataSource from '../../config/db';
import { Release } from '../../entities/Release';
import { ReleasePreSave } from '../../entities/ReleasePreSave';
import { ReleaseTrack } from '../../entities/ReleaseTrack';
import { DEFAULT_SAVE_COLLECTION, UserSave } from '../../entities/UserSave';
import { AppError } from '../../errors/AppError';
import { PreSaveService } from '../PreSaveService';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const RELEASE = '33333333-3333-4333-8333-333333333333';
const SONG = '44444444-4444-4444-8444-444444444444';
const SONG_2 = '55555555-5555-4555-8555-555555555555';

const mockPreSaveRepo = {
  findOne: jest.fn(),
  find: jest.fn(),
  count: jest.fn(),
  create: jest.fn(),
  save: jest.fn(),
  remove: jest.fn(),
};
const mockReleaseRepo = { findOneBy: jest.fn() };
const mockTrackRepo = { find: jest.fn() };
const mockSaveRepo = { findOne: jest.fn(), create: jest.fn(), save: jest.fn() };

function makeRelease(releaseDate: Date | string = '2099-01-01T00:00:00Z'): Release {
  return { id: RELEASE, releaseDate } as Release;
}

function makePreSave(overrides: Partial<ReleasePreSave> = {}): ReleasePreSave {
  return {
    id: 'presave-1',
    userId: USER,
    releaseId: RELEASE,
    fulfilledAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  } as ReleasePreSave;
}

let service: PreSaveService;

beforeEach(() => {
  jest.clearAllMocks();
  mockPreSaveRepo.create.mockImplementation((input: Partial<ReleasePreSave>) => ({ ...input }));
  mockPreSaveRepo.save.mockImplementation(async (input: unknown) => input);
  mockReleaseRepo.findOneBy.mockResolvedValue(makeRelease());
  mockPreSaveRepo.findOne.mockResolvedValue(null);
  mockPreSaveRepo.find.mockResolvedValue([]);
  mockPreSaveRepo.count.mockResolvedValue(0);
  mockTrackRepo.find.mockResolvedValue([]);
  mockSaveRepo.findOne.mockResolvedValue(null);
  mockSaveRepo.create.mockImplementation((input: Partial<UserSave>) => ({ ...input }));
  mockSaveRepo.save.mockImplementation(async (input: unknown) => input);
  (AppDataSource.getRepository as jest.Mock).mockImplementation((entity: unknown) => {
    if (entity === ReleasePreSave) return mockPreSaveRepo;
    if (entity === Release) return mockReleaseRepo;
    if (entity === ReleaseTrack) return mockTrackRepo;
    if (entity === UserSave) return mockSaveRepo;
    throw new Error('unexpected repository');
  });
  service = new PreSaveService();
});

const expectValidation = async (promise: Promise<unknown>) => {
  await expect(promise).rejects.toBeInstanceOf(AppError);
  await expect(promise).rejects.toMatchObject({ statusCode: 400 });
};

describe('PreSaveService.preSave', () => {
  it('creates a pre-save for an upcoming release', async () => {
    mockPreSaveRepo.save.mockImplementation(async (row: Partial<ReleasePreSave>) => ({
      ...row,
      id: 'presave-new',
    }));

    await expect(service.preSave(USER, RELEASE)).resolves.toEqual({
      preSave: { userId: USER, releaseId: RELEASE, id: 'presave-new' },
      alreadyPreSaved: false,
    });
    expect(mockPreSaveRepo.create).toHaveBeenCalledWith({ userId: USER, releaseId: RELEASE });
  });

  it('returns an existing row and treats a unique-key race as an idempotent request', async () => {
    const existing = makePreSave();
    mockPreSaveRepo.findOne.mockResolvedValueOnce(existing);
    await expect(service.preSave(USER, RELEASE)).resolves.toEqual({
      preSave: existing,
      alreadyPreSaved: true,
    });
    expect(mockPreSaveRepo.save).not.toHaveBeenCalled();

    const raced = makePreSave({ id: 'raced' });
    mockPreSaveRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(raced);
    mockPreSaveRepo.save.mockRejectedValueOnce(new Error('duplicate key'));
    await expect(service.preSave(USER, RELEASE)).resolves.toEqual({
      preSave: raced,
      alreadyPreSaved: true,
    });
  });

  it('rejects invalid ids, unavailable releases, and unreconciled save failures', async () => {
    await expectValidation(service.preSave('invalid', RELEASE));
    mockReleaseRepo.findOneBy.mockResolvedValue(null);
    await expect(service.preSave(USER, RELEASE)).rejects.toMatchObject({ statusCode: 404 });

    mockReleaseRepo.findOneBy.mockResolvedValue(makeRelease(new Date('2020-01-01')));
    await expect(service.preSave(USER, RELEASE)).rejects.toMatchObject({ statusCode: 400 });

    mockReleaseRepo.findOneBy.mockResolvedValue(makeRelease());
    mockPreSaveRepo.findOne.mockResolvedValue(null);
    mockPreSaveRepo.save.mockRejectedValue(new Error('write failed'));
    await expect(service.preSave(USER, RELEASE)).rejects.toThrow('write failed');
  });
});

describe('PreSaveService.unPreSave', () => {
  it('removes the fan release association', async () => {
    const row = makePreSave();
    mockPreSaveRepo.findOne.mockResolvedValue(row);

    await expect(service.unPreSave(USER, RELEASE)).resolves.toBeUndefined();
    expect(mockPreSaveRepo.remove).toHaveBeenCalledWith(row);
  });

  it('rejects invalid ids and missing pre-saves', async () => {
    await expectValidation(service.unPreSave(USER, 'bad-id'));
    await expect(service.unPreSave(USER, RELEASE)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPreSaveRepo.remove).not.toHaveBeenCalled();
  });

  it('propagates repository failures', async () => {
    mockPreSaveRepo.findOne.mockRejectedValue(new Error('read failed'));

    await expect(service.unPreSave(USER, RELEASE)).rejects.toThrow('read failed');
  });
});

describe('PreSaveService.getStatus', () => {
  it('returns a fan status, total count, and upcoming state', async () => {
    mockPreSaveRepo.findOne.mockResolvedValue(makePreSave());
    mockPreSaveRepo.count.mockResolvedValue(7);

    await expect(service.getStatus(USER, RELEASE)).resolves.toEqual({
      releaseId: RELEASE,
      isPreSaved: true,
      preSaveCount: 7,
      isPublished: false,
    });
  });

  it('handles no pre-save and an already-published release', async () => {
    mockReleaseRepo.findOneBy.mockResolvedValue(makeRelease(new Date('2020-01-01')));
    mockPreSaveRepo.findOne.mockResolvedValue(null);
    mockPreSaveRepo.count.mockResolvedValue(0);

    await expect(service.getStatus(USER, RELEASE)).resolves.toMatchObject({
      isPreSaved: false,
      preSaveCount: 0,
      isPublished: true,
    });
  });

  it('rejects invalid or unknown releases and propagates query errors', async () => {
    await expectValidation(service.getStatus(USER, 'bad-id'));
    mockReleaseRepo.findOneBy.mockResolvedValue(null);
    await expect(service.getStatus(USER, RELEASE)).rejects.toMatchObject({ statusCode: 404 });

    mockReleaseRepo.findOneBy.mockResolvedValue(makeRelease());
    mockPreSaveRepo.count.mockRejectedValue(new Error('count failed'));
    await expect(service.getStatus(USER, RELEASE)).rejects.toThrow('count failed');
  });
});

describe('PreSaveService.listForUser', () => {
  it('returns relation-loaded pre-saves newest first', async () => {
    const rows = [makePreSave()];
    mockPreSaveRepo.find.mockResolvedValue(rows);

    await expect(service.listForUser(USER)).resolves.toBe(rows);
    expect(mockPreSaveRepo.find).toHaveBeenCalledWith({
      where: { userId: USER },
      relations: ['release'],
      order: { createdAt: 'DESC' },
    });
  });

  it('rejects invalid users and propagates repository failures', async () => {
    await expectValidation(service.listForUser('bad-id'));
    mockPreSaveRepo.find.mockRejectedValue(new Error('list failed'));

    await expect(service.listForUser(USER)).rejects.toThrow('list failed');
  });
});

describe('PreSaveService.fulfillForRelease', () => {
  it('creates unique library saves for each pending fan and marks them fulfilled', async () => {
    const pending = [
      makePreSave({ userId: USER }),
      makePreSave({ id: 'presave-2', userId: OTHER_USER }),
    ];
    mockPreSaveRepo.find.mockResolvedValue(pending);
    mockTrackRepo.find.mockResolvedValue([
      { songId: SONG },
      { songId: SONG },
      { songId: SONG_2 },
    ] as ReleaseTrack[]);

    await expect(service.fulfillForRelease(RELEASE)).resolves.toEqual({
      fulfilled: 2,
      savesCreated: 4,
    });
    expect(mockSaveRepo.save).toHaveBeenCalledTimes(4);
    expect(mockSaveRepo.create).toHaveBeenCalledWith({
      userId: OTHER_USER,
      songId: SONG_2,
      collection: DEFAULT_SAVE_COLLECTION,
    });
    expect(pending.every((row) => row.fulfilledAt instanceof Date)).toBe(true);
    expect(mockPreSaveRepo.save).toHaveBeenCalledWith(pending);
  });

  it('skips fulfilled rows, existing saves, and empty track lists', async () => {
    mockPreSaveRepo.find.mockResolvedValue([
      makePreSave({ fulfilledAt: new Date() }),
      makePreSave({ id: 'pending', userId: USER, fulfilledAt: null }),
    ]);
    mockTrackRepo.find.mockResolvedValue([{ songId: SONG }] as ReleaseTrack[]);
    mockSaveRepo.findOne.mockResolvedValue({ id: 'already-saved' });

    await expect(service.fulfillForRelease(RELEASE)).resolves.toEqual({
      fulfilled: 1,
      savesCreated: 0,
    });
    expect(mockSaveRepo.save).not.toHaveBeenCalled();

    mockPreSaveRepo.find.mockResolvedValue([]);
    await expect(service.fulfillForRelease(RELEASE)).resolves.toEqual({
      fulfilled: 0,
      savesCreated: 0,
    });
    expect(mockTrackRepo.find).toHaveBeenCalledTimes(1);
  });

  it('handles a concurrent library save but reports an unreconciled failure', async () => {
    const pending = [makePreSave()];
    mockPreSaveRepo.find.mockResolvedValue(pending);
    mockTrackRepo.find.mockResolvedValue([{ songId: SONG }] as ReleaseTrack[]);
    mockSaveRepo.save.mockRejectedValue(new Error('unique violation'));
    mockSaveRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'raced' });

    await expect(service.fulfillForRelease(RELEASE)).resolves.toMatchObject({
      fulfilled: 1,
      savesCreated: 0,
    });

    mockPreSaveRepo.find.mockResolvedValue([makePreSave()]);
    mockSaveRepo.findOne.mockResolvedValue(null);
    await expect(service.fulfillForRelease(RELEASE)).rejects.toThrow(
      'Failed to save pre-saved song to library',
    );
  });

  it('rejects invalid ids and propagates read or fulfillment-write failures', async () => {
    await expectValidation(service.fulfillForRelease('bad-id'));
    mockPreSaveRepo.find.mockRejectedValue(new Error('read failed'));
    await expect(service.fulfillForRelease(RELEASE)).rejects.toThrow('read failed');

    mockPreSaveRepo.find.mockResolvedValue([makePreSave()]);
    mockTrackRepo.find.mockRejectedValue(new Error('tracks failed'));
    await expect(service.fulfillForRelease(RELEASE)).rejects.toThrow('tracks failed');

    mockTrackRepo.find.mockResolvedValue([]);
    mockPreSaveRepo.save.mockRejectedValue(new Error('fulfill failed'));
    await expect(service.fulfillForRelease(RELEASE)).rejects.toThrow('fulfill failed');
  });
});
