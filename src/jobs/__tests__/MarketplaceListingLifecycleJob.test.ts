const sweep = jest.fn();

jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../services/Marketplace/MarketplaceListingService', () => ({
  MarketplaceListingService: jest.fn().mockImplementation(() => ({ sweep })),
}));

import logger from '../../config/logger';
import {
  LifecycleReport,
  MarketplaceListingService,
} from '../../services/Marketplace/MarketplaceListingService';
import { runMarketplaceListingLifecycleJob } from '../MarketplaceListingLifecycleJob';

const mockedLogger = logger as unknown as Record<'info' | 'warn' | 'error', jest.Mock>;

function report(overrides: Partial<LifecycleReport> = {}): LifecycleReport {
  return {
    scanned: 0,
    confirmed: 0,
    sold: 0,
    cancelled: 0,
    expired: 0,
    failed: 0,
    pruned: 0,
    timestamp: '2026-12-17T00:00:00.000Z',
    ...overrides,
  };
}

describe('runMarketplaceListingLifecycleJob', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('runs a sweep and logs a summary when listings were scanned', async () => {
    const result = report({ scanned: 5, expired: 2, failed: 1, pruned: 3 });
    sweep.mockResolvedValueOnce(result);

    await expect(runMarketplaceListingLifecycleJob()).resolves.toBe(result);

    expect(MarketplaceListingService).toHaveBeenCalledTimes(1);
    expect(sweep).toHaveBeenCalledWith({});
    expect(mockedLogger.info).toHaveBeenCalledWith(
      { scanned: 5, expired: 2, failed: 1, pruned: 3 },
      'Marketplace listing lifecycle job finished',
    );
  });

  it('forwards sweep options (clock, window, retention) to the service', async () => {
    sweep.mockResolvedValueOnce(report());
    const options = {
      now: new Date('2026-12-17T12:00:00Z'),
      confirmationWindowMs: 60_000,
      retentionDays: 7,
    };

    await runMarketplaceListingLifecycleJob(options);

    expect(sweep).toHaveBeenCalledWith(options);
  });

  it('stays quiet when there is nothing to scan', async () => {
    sweep.mockResolvedValueOnce(report());

    const result = await runMarketplaceListingLifecycleJob();

    expect(result.scanned).toBe(0);
    expect(mockedLogger.info).not.toHaveBeenCalled();
  });

  it('is safe to re-run: listings moved to a terminal status are not processed again', async () => {
    const now = new Date('2026-12-17T12:00:00Z');
    sweep
      .mockResolvedValueOnce(report({ scanned: 3, expired: 2, failed: 1 }))
      .mockResolvedValueOnce(report());

    const first = await runMarketplaceListingLifecycleJob({ now });
    const second = await runMarketplaceListingLifecycleJob({ now });

    expect(first).toMatchObject({ scanned: 3, expired: 2, failed: 1 });
    expect(second).toMatchObject({ scanned: 0, expired: 0, failed: 0, pruned: 0 });
    expect(sweep).toHaveBeenNthCalledWith(1, { now });
    expect(sweep).toHaveBeenNthCalledWith(2, { now });
    // Only the run that actually did work is logged.
    expect(mockedLogger.info).toHaveBeenCalledTimes(1);
  });

  it('propagates a sweep failure to the caller without logging a summary', async () => {
    sweep.mockRejectedValueOnce(new Error('connection reset'));

    await expect(runMarketplaceListingLifecycleJob()).rejects.toThrow('connection reset');
    expect(mockedLogger.info).not.toHaveBeenCalled();
  });

  it('recovers on the next run after a failed sweep', async () => {
    sweep
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(report({ scanned: 2, expired: 2 }));

    await expect(runMarketplaceListingLifecycleJob()).rejects.toThrow();
    await expect(runMarketplaceListingLifecycleJob()).resolves.toMatchObject({
      scanned: 2,
      expired: 2,
    });
    expect(MarketplaceListingService).toHaveBeenCalledTimes(2);
  });
});
