const processDueDeletions = jest.fn();

jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../services/AccountDeletionService', () => ({
  AccountDeletionService: jest.fn().mockImplementation(() => ({ processDueDeletions })),
}));

import logger from '../../config/logger';
import { AccountDeletionService } from '../../services/AccountDeletionService';
import { runAccountDeletionJob } from '../AccountDeletionJob';

const mockedLogger = logger as unknown as Record<'info' | 'warn' | 'error', jest.Mock>;

describe('runAccountDeletionJob', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('processes due deletions and reports the outcome counts', async () => {
    const outcomes = [
      { userId: 'u1', ok: true },
      { userId: 'u2', ok: true },
    ];
    processDueDeletions.mockResolvedValueOnce(outcomes);

    const result = await runAccountDeletionJob();

    expect(result).toEqual(outcomes);
    expect(AccountDeletionService).toHaveBeenCalledTimes(1);
    expect(processDueDeletions).toHaveBeenCalledWith(undefined);
    expect(mockedLogger.info).toHaveBeenCalledWith(
      { processed: 2, succeeded: 2, failed: 0 },
      'Account deletion job finished',
    );
    expect(mockedLogger.error).not.toHaveBeenCalled();
  });

  it('passes the batch limit through to the service', async () => {
    processDueDeletions.mockResolvedValueOnce([]);

    await runAccountDeletionJob(25);

    expect(processDueDeletions).toHaveBeenCalledWith(25);
  });

  it('reports partial failure without throwing, so the rest of the batch is kept', async () => {
    const outcomes = [
      { userId: 'u1', ok: true },
      { userId: 'u2', ok: false, error: 'storage unavailable' },
      { userId: 'u3', ok: true },
    ];
    processDueDeletions.mockResolvedValueOnce(outcomes);

    const result = await runAccountDeletionJob();

    expect(result).toEqual(outcomes);
    expect(mockedLogger.info).toHaveBeenCalledWith(
      { processed: 3, succeeded: 2, failed: 1 },
      'Account deletion job finished',
    );
    expect(mockedLogger.error).toHaveBeenCalledWith(
      { failed: 1 },
      'Some account erasures failed and will be retried on the next run',
    );
  });

  it('handles an empty queue as a no-op', async () => {
    processDueDeletions.mockResolvedValueOnce([]);

    const result = await runAccountDeletionJob();

    expect(result).toEqual([]);
    expect(mockedLogger.info).toHaveBeenCalledWith(
      { processed: 0, succeeded: 0, failed: 0 },
      'Account deletion job finished',
    );
    expect(mockedLogger.error).not.toHaveBeenCalled();
  });

  it('is safe to re-run: a second pass only sees what the service still reports as due', async () => {
    processDueDeletions
      .mockResolvedValueOnce([
        { userId: 'u1', ok: true },
        { userId: 'u2', ok: false, error: 'timeout' },
      ])
      .mockResolvedValueOnce([{ userId: 'u2', ok: true }])
      .mockResolvedValueOnce([]);

    const first = await runAccountDeletionJob();
    const second = await runAccountDeletionJob();
    const third = await runAccountDeletionJob();

    expect(first.map((o) => o.userId)).toEqual(['u1', 'u2']);
    // Only the failed account is retried; u1 is not processed twice.
    expect(second).toEqual([{ userId: 'u2', ok: true }]);
    expect(third).toEqual([]);
    expect(processDueDeletions).toHaveBeenCalledTimes(3);
    // Each run builds its own service instance, so no state leaks between runs.
    expect(AccountDeletionService).toHaveBeenCalledTimes(3);
  });

  it('propagates a service failure to the caller without logging success', async () => {
    processDueDeletions.mockRejectedValueOnce(new Error('db down'));

    await expect(runAccountDeletionJob()).rejects.toThrow('db down');
    expect(mockedLogger.info).not.toHaveBeenCalled();
  });
});
