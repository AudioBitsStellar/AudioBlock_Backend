const generateReport = jest.fn();

jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../services/RoyaltyPayoutDryRunService', () => ({
  RoyaltyPayoutDryRunService: jest.fn().mockImplementation(() => ({ generateReport })),
}));

import logger from '../../config/logger';
import { RoyaltyPayoutDryRunService } from '../../services/RoyaltyPayoutDryRunService';
import type { RoyaltyPayoutDryRunReport } from '../../types';
import { runRoyaltyPayoutDryRunJob } from '../RoyaltyPayoutDryRunJob';

const mockedLogger = logger as unknown as Record<'info' | 'warn' | 'error', jest.Mock>;

function dryRunReport(
  overrides: Partial<RoyaltyPayoutDryRunReport> = {},
): RoyaltyPayoutDryRunReport {
  return {
    ranAt: '2026-12-17T00:00:00.000Z',
    mode: 'dry-run',
    checked: 2,
    wouldReconcile: 1,
    wouldFlagDiscrepancy: 1,
    discrepancies: [],
    totalGrossStroops: '3000',
    expectedToPay: [{ recipientPublicKey: 'GABC', amountStroops: '3000' }],
    heldCount: 0,
    written: false,
    ...overrides,
  } as RoyaltyPayoutDryRunReport;
}

describe('runRoyaltyPayoutDryRunJob', () => {
  const originalMode = process.env.ROYALTY_PAYOUT_MODE;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.ROYALTY_PAYOUT_MODE;
  });

  afterAll(() => {
    if (originalMode === undefined) delete process.env.ROYALTY_PAYOUT_MODE;
    else process.env.ROYALTY_PAYOUT_MODE = originalMode;
  });

  it('generates and logs the dry-run report in the default (dry-run) mode', async () => {
    const report = dryRunReport();
    generateReport.mockResolvedValueOnce(report);

    await expect(runRoyaltyPayoutDryRunJob()).resolves.toBe(report);

    expect(RoyaltyPayoutDryRunService).toHaveBeenCalledTimes(1);
    expect(generateReport).toHaveBeenCalledTimes(1);
    expect(mockedLogger.info).toHaveBeenCalledWith({ report }, 'Royalty payout dry-run report');
    expect(mockedLogger.warn).not.toHaveBeenCalled();
  });

  it('still reports in enabled mode', async () => {
    process.env.ROYALTY_PAYOUT_MODE = 'enabled';
    generateReport.mockResolvedValueOnce(dryRunReport({ mode: 'enabled' }));

    const result = await runRoyaltyPayoutDryRunJob();

    expect(result).not.toBeNull();
    expect(generateReport).toHaveBeenCalledTimes(1);
  });

  it.each(['disabled', ' DISABLED '])(
    'refuses without touching the ledger when ROYALTY_PAYOUT_MODE=%j',
    async (mode) => {
      process.env.ROYALTY_PAYOUT_MODE = mode;

      await expect(runRoyaltyPayoutDryRunJob()).resolves.toBeNull();

      expect(RoyaltyPayoutDryRunService).not.toHaveBeenCalled();
      expect(generateReport).not.toHaveBeenCalled();
      expect(mockedLogger.warn).toHaveBeenCalledWith(
        { mode: 'disabled' },
        'Royalty payout dry run refused: ROYALTY_PAYOUT_MODE=disabled',
      );
    },
  );

  it('treats an unknown mode as dry-run rather than refusing', async () => {
    process.env.ROYALTY_PAYOUT_MODE = 'bogus';
    generateReport.mockResolvedValueOnce(dryRunReport());

    await expect(runRoyaltyPayoutDryRunJob()).resolves.not.toBeNull();
    expect(generateReport).toHaveBeenCalledTimes(1);
  });

  it('is safe to re-run: every run is read-only and reports written=false', async () => {
    generateReport
      .mockResolvedValueOnce(dryRunReport({ ranAt: '2026-12-17T00:00:00.000Z' }))
      .mockResolvedValueOnce(dryRunReport({ ranAt: '2026-12-17T01:00:00.000Z' }));

    const first = await runRoyaltyPayoutDryRunJob();
    const second = await runRoyaltyPayoutDryRunJob();

    expect(first?.written).toBe(false);
    expect(second?.written).toBe(false);
    expect(second?.checked).toBe(first?.checked);
    expect(second?.expectedToPay).toEqual(first?.expectedToPay);
    expect(RoyaltyPayoutDryRunService).toHaveBeenCalledTimes(2);
  });

  it('propagates a report failure without logging a report', async () => {
    generateReport.mockRejectedValueOnce(new Error('ledger query failed'));

    await expect(runRoyaltyPayoutDryRunJob()).rejects.toThrow('ledger query failed');
    expect(mockedLogger.info).not.toHaveBeenCalled();
  });
});
