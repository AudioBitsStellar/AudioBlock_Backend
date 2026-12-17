import 'reflect-metadata';

const mockGetRepository = jest.fn();
const mockGetRoyaltyPayoutEvents = jest.fn();

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: mockGetRepository },
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../config/soroban', () => ({
  SorobanContracts: { royalty: 'royalty-contract' },
  getSorobanNetwork: jest.fn(() => 'testnet'),
}));
jest.mock('../../services/Soroban/SorobanService', () => ({
  SorobanService: jest.fn().mockImplementation(() => ({
    getRoyaltyPayoutEvents: mockGetRoyaltyPayoutEvents,
  })),
}));
jest.mock('../../services/Compliance/SanctionsScreeningService', () => ({
  SanctionsScreeningService: jest.fn(),
}));
jest.mock('../../services/NotificationService', () => ({
  NotificationService: jest.fn(),
}));
jest.mock('../../services/MetricsService', () => ({
  royaltiesPaidTotal: { inc: jest.fn() },
}));

import { RoyaltyPayoutStatus } from '../../entities/RoyaltyPayout';
import { runRoyaltyReconciliationJob } from '../RoyaltyReconciliationJob';

type TestPayout = {
  id: string;
  saleEventId: string;
  status: RoyaltyPayoutStatus;
  expectedSplits: Array<{
    recipientPublicKey: string;
    expectedAmount: string;
    actualAmount?: string;
  }>;
  [key: string]: unknown;
};

function makePayout(id: string, saleEventId = id): TestPayout {
  return {
    id,
    saleEventId,
    status: RoyaltyPayoutStatus.PENDING,
    expectedSplits: [{ recipientPublicKey: 'GRECIPIENT', expectedAmount: '100' }],
  };
}

function makeEvent(saleEventId: string, amountStroops = '100') {
  return {
    saleEventId,
    onChainEventId: `chain-${saleEventId}`,
    recipientPublicKey: 'GRECIPIENT',
    amountStroops,
  };
}

describe('runRoyaltyReconciliationJob', () => {
  let payouts: TestPayout[];
  let failedSaveIds: Set<string>;
  const mockSave = jest.fn();
  const mockFindBy = jest.fn();

  beforeEach(() => {
    payouts = [makePayout('payout-1')];
    failedSaveIds = new Set();
    mockFindBy.mockReset().mockImplementation(async () =>
      payouts
        .filter(
          (payout) =>
            payout.status === RoyaltyPayoutStatus.PENDING ||
            payout.status === RoyaltyPayoutStatus.DISCREPANCY,
        )
        .map((payout) => ({
          ...payout,
          expectedSplits: payout.expectedSplits.map((split) => ({ ...split })),
        })),
    );
    mockSave.mockReset().mockImplementation(async (payout: TestPayout) => {
      if (failedSaveIds.has(payout.id)) {
        failedSaveIds.delete(payout.id);
        throw new Error('payout save failed');
      }

      payouts = payouts.map((persisted) =>
        persisted.id === payout.id ? { ...payout } : persisted,
      );
      return payout;
    });
    mockGetRepository.mockReset().mockReturnValue({ findBy: mockFindBy, save: mockSave });
    mockGetRoyaltyPayoutEvents
      .mockReset()
      .mockImplementation(async (_contract: string, ids: string[]) =>
        ids.map((saleEventId) => makeEvent(saleEventId)),
      );
  });

  it('passes a clean reconciliation report', async () => {
    await expect(runRoyaltyReconciliationJob()).resolves.toMatchObject({
      checked: 1,
      reconciled: 1,
      discrepancies: [],
      passed: true,
    });
    expect(payouts[0].status).toBe(RoyaltyPayoutStatus.RECONCILED);
    expect(mockGetRoyaltyPayoutEvents).toHaveBeenCalledTimes(1);
  });

  it('reports recipient-level discrepancies without treating the pass as clean', async () => {
    mockGetRoyaltyPayoutEvents.mockResolvedValue([makeEvent('payout-1', '90')]);

    await expect(runRoyaltyReconciliationJob()).resolves.toMatchObject({
      checked: 1,
      reconciled: 0,
      discrepancies: [
        {
          saleEventId: 'payout-1',
          recipientPublicKey: 'GRECIPIENT',
          expectedAmount: '100',
          actualAmount: '90',
        },
      ],
      passed: false,
    });
    expect(payouts[0].status).toBe(RoyaltyPayoutStatus.DISCREPANCY);
  });

  it('does not reprocess reconciled payouts on a repeat run', async () => {
    await expect(runRoyaltyReconciliationJob()).resolves.toMatchObject({
      checked: 1,
      passed: true,
    });
    await expect(runRoyaltyReconciliationJob()).resolves.toMatchObject({
      checked: 0,
      reconciled: 0,
      discrepancies: [],
      passed: true,
    });

    expect(mockGetRoyaltyPayoutEvents).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('propagates partial save failures and retries only the uncommitted payout', async () => {
    payouts.push(makePayout('payout-2'));
    failedSaveIds.add('payout-2');

    await expect(runRoyaltyReconciliationJob()).rejects.toThrow('payout save failed');
    expect(payouts.find((payout) => payout.id === 'payout-1')?.status).toBe(
      RoyaltyPayoutStatus.RECONCILED,
    );
    expect(payouts.find((payout) => payout.id === 'payout-2')?.status).toBe(
      RoyaltyPayoutStatus.PENDING,
    );

    await expect(runRoyaltyReconciliationJob()).resolves.toMatchObject({
      checked: 1,
      reconciled: 1,
      passed: true,
    });
    expect(payouts.every((payout) => payout.status === RoyaltyPayoutStatus.RECONCILED)).toBe(true);
    expect(mockSave).toHaveBeenCalledTimes(3);
  });

  it('propagates an on-chain read failure instead of returning a success-shaped report', async () => {
    mockGetRoyaltyPayoutEvents.mockRejectedValue(new Error('Soroban RPC unavailable'));

    await expect(runRoyaltyReconciliationJob()).rejects.toThrow('Soroban RPC unavailable');
    expect(mockSave).not.toHaveBeenCalled();
  });
});
