const getRawMany = jest.fn();
const queryBuilder = {
  select: jest.fn(),
  addSelect: jest.fn(),
  innerJoin: jest.fn(),
  where: jest.fn(),
  groupBy: jest.fn(),
  addGroupBy: jest.fn(),
  getRawMany,
};
const createQueryBuilder = jest.fn(() => queryBuilder);
const getRepository = jest.fn(() => ({ createQueryBuilder }));
const createLogEntry = jest.fn();

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: (...args: unknown[]) => getRepository(...(args as [])) },
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../entities/SongPlayEvent', () => ({ SongPlayEvent: class SongPlayEvent {} }));
jest.mock('../../services/TransactionLogService', () => ({
  TransactionLogService: jest.fn().mockImplementation(() => ({ createLogEntry })),
}));

import logger from '../../config/logger';
import { SongPlayEvent } from '../../entities/SongPlayEvent';
import { runPlaybackAggregationJob } from '../DailyPlaybackAggregationJob';

const mockedLogger = logger as unknown as Record<'info' | 'warn' | 'error', jest.Mock>;
const NOW = new Date('2026-12-17T06:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

const rows = [
  { songId: 'song-1', artistId: 'artist-1', playCount: '12' },
  { songId: 'song-2', artistId: 'artist-1', playCount: '3' },
  { songId: 'song-3', artistId: 'artist-2', playCount: '1' },
];

describe('runPlaybackAggregationJob', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);
    for (const fn of ['select', 'addSelect', 'innerJoin', 'where', 'groupBy', 'addGroupBy']) {
      (queryBuilder as unknown as Record<string, jest.Mock>)[fn].mockReturnValue(queryBuilder);
    }
    createLogEntry.mockResolvedValue({});
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('writes one aggregation log entry per song/artist group', async () => {
    getRawMany.mockResolvedValueOnce(rows);

    await runPlaybackAggregationJob();

    expect(getRepository).toHaveBeenCalledWith(SongPlayEvent);
    expect(createLogEntry).toHaveBeenCalledTimes(3);
    expect(createLogEntry).toHaveBeenNthCalledWith(
      1,
      'artist-1',
      '',
      'DAILY_PLAYBACK_AGGREGATION',
      'Song song-1 received 12 plays in the last 24 hours.',
    );
    expect(createLogEntry).toHaveBeenNthCalledWith(
      3,
      'artist-2',
      '',
      'DAILY_PLAYBACK_AGGREGATION',
      'Song song-3 received 1 plays in the last 24 hours.',
    );
    expect(mockedLogger.info).toHaveBeenCalledWith('Aggregated playback data for 3 songs.');
  });

  it('queries exactly the trailing 24-hour window, grouped by song and artist', async () => {
    getRawMany.mockResolvedValueOnce([]);

    await runPlaybackAggregationJob();

    expect(queryBuilder.where).toHaveBeenCalledWith('event.playedAt BETWEEN :start AND :end', {
      start: new Date(NOW.getTime() - DAY_MS),
      end: NOW,
    });
    expect(queryBuilder.groupBy).toHaveBeenCalledWith('event.songId');
    expect(queryBuilder.addGroupBy).toHaveBeenCalledWith('song.artistId');
  });

  it('does nothing when there are no playback events', async () => {
    getRawMany.mockResolvedValueOnce([]);

    await runPlaybackAggregationJob();

    expect(createLogEntry).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith(
      'No playback events to aggregate for the past 24 hours',
    );
  });

  it('is deterministic on re-run within the same instant: same window, same entries', async () => {
    getRawMany.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows);

    await runPlaybackAggregationJob();
    const firstRun = createLogEntry.mock.calls.slice();
    createLogEntry.mockClear();
    await runPlaybackAggregationJob();

    expect(createLogEntry.mock.calls).toEqual(firstRun);
    const windows = queryBuilder.where.mock.calls.map((call) => call[1]);
    expect(windows[0]).toEqual(windows[1]);
  });

  it('moves the window forward on the next day so earlier events are not re-counted', async () => {
    getRawMany.mockResolvedValue([]);

    await runPlaybackAggregationJob();
    jest.setSystemTime(new Date(NOW.getTime() + DAY_MS));
    await runPlaybackAggregationJob();

    const [first, second] = queryBuilder.where.mock.calls.map((call) => call[1]);
    expect(second.start).toEqual(first.end);
    expect(second.end.getTime() - first.end.getTime()).toBe(DAY_MS);
  });

  it('stops at the first failed log write and propagates the error', async () => {
    getRawMany.mockResolvedValueOnce(rows);
    createLogEntry.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('insert failed'));

    await expect(runPlaybackAggregationJob()).rejects.toThrow('insert failed');

    // The first row was written, the failing row was attempted, the rest were skipped.
    expect(createLogEntry).toHaveBeenCalledTimes(2);
    expect(mockedLogger.info).not.toHaveBeenCalledWith('Aggregated playback data for 3 songs.');
  });

  it('propagates a query failure without writing any log entries', async () => {
    getRawMany.mockRejectedValueOnce(new Error('relation does not exist'));

    await expect(runPlaybackAggregationJob()).rejects.toThrow('relation does not exist');
    expect(createLogEntry).not.toHaveBeenCalled();
  });
});
