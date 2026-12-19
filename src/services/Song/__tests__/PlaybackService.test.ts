import 'reflect-metadata';

jest.mock('../../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

import AppDataSource from '../../../config/db';
import { PlaybackService } from '../PlaybackService';
import { Song } from '../../../entities/Song';
import { SongPlayEvent } from '../../../entities/SongPlayEvent';

const mockSongRepo = {
  increment: jest.fn(),
};

const mockPlayEventRepo = {
  create: jest.fn((e: Partial<SongPlayEvent>) => ({ ...e }) as SongPlayEvent),
  save: jest.fn(async (e: SongPlayEvent) => e),
};

let service: PlaybackService;

beforeEach(() => {
  jest.clearAllMocks();
  (AppDataSource.getRepository as jest.Mock).mockImplementation((entity: unknown) => {
    if (entity === Song) return mockSongRepo;
    if (entity === SongPlayEvent) return mockPlayEventRepo;
    throw new Error('unexpected repository');
  });
  mockSongRepo.increment.mockResolvedValue({ affected: 1 });
  service = new PlaybackService();
});

describe('PlaybackService.recordPlayback', () => {
  it('increments playCount atomically and records a play event for a signed-in listener', async () => {
    await expect(service.recordPlayback('song-1', 'user-1', '203.0.113.7')).resolves.toBe(true);

    expect(mockSongRepo.increment).toHaveBeenCalledWith({ id: 'song-1' }, 'playCount', 1);
    expect(mockPlayEventRepo.create).toHaveBeenCalledWith({
      songId: 'song-1',
      listenerId: 'user-1',
      listenerKey: null,
    });
    expect(mockPlayEventRepo.save).toHaveBeenCalledWith({
      songId: 'song-1',
      listenerId: 'user-1',
      listenerKey: null,
    });
  });

  it('does not store the IP of a signed-in listener', async () => {
    await service.recordPlayback('song-1', 'user-1', '203.0.113.7');

    expect(JSON.stringify(mockPlayEventRepo.save.mock.calls[0][0])).not.toContain('203.0.113.7');
  });

  it('keys an anonymous play by IP', async () => {
    await service.recordPlayback('song-1', null, '203.0.113.7');

    expect(mockPlayEventRepo.create).toHaveBeenCalledWith({
      songId: 'song-1',
      listenerId: null,
      listenerKey: '203.0.113.7',
    });
  });

  it('treats an empty userId as anonymous', async () => {
    await service.recordPlayback('song-1', '', '198.51.100.2');

    expect(mockPlayEventRepo.create).toHaveBeenCalledWith({
      songId: 'song-1',
      listenerId: null,
      listenerKey: '198.51.100.2',
    });
  });

  it('increments before saving the event', async () => {
    const order: string[] = [];
    mockSongRepo.increment.mockImplementation(async () => {
      order.push('increment');
    });
    mockPlayEventRepo.save.mockImplementation(async (e: SongPlayEvent) => {
      order.push('save');
      return e;
    });

    await service.recordPlayback('song-1', 'user-1', 'ip');

    expect(order).toEqual(['increment', 'save']);
  });

  it('counts every call, with no de-duplication of repeat plays', async () => {
    await service.recordPlayback('song-1', 'user-1', 'ip');
    await service.recordPlayback('song-1', 'user-1', 'ip');

    expect(mockSongRepo.increment).toHaveBeenCalledTimes(2);
    expect(mockPlayEventRepo.save).toHaveBeenCalledTimes(2);
  });

  it('still records the event when no song row matched the increment', async () => {
    mockSongRepo.increment.mockResolvedValue({ affected: 0 });

    await expect(service.recordPlayback('missing-song', null, 'ip')).resolves.toBe(true);
    expect(mockPlayEventRepo.save).toHaveBeenCalledTimes(1);
  });

  it('propagates an increment failure and records no event', async () => {
    mockSongRepo.increment.mockRejectedValue(new Error('db down'));

    await expect(service.recordPlayback('song-1', 'user-1', 'ip')).rejects.toThrow('db down');
    expect(mockPlayEventRepo.create).not.toHaveBeenCalled();
    expect(mockPlayEventRepo.save).not.toHaveBeenCalled();
  });

  it('propagates an event-save failure after the count was already incremented', async () => {
    mockPlayEventRepo.save.mockRejectedValue(new Error('insert failed'));

    await expect(service.recordPlayback('song-1', 'user-1', 'ip')).rejects.toThrow('insert failed');
    expect(mockSongRepo.increment).toHaveBeenCalledTimes(1);
  });
});
