import 'reflect-metadata';

const mockDataSource = { getRepository: jest.fn() };
const mockGetRoyaltyPayoutEvents = jest.fn();

jest.mock('../../config/db', () => ({ __esModule: true, default: mockDataSource }));
jest.mock('../../config/soroban', () => ({
  SorobanContracts: { royalty: 'royalty-contract' },
}));
jest.mock('../../config/royaltyPayoutMode', () => ({
  getRoyaltyPayoutMode: jest.fn(() => 'dry-run'),
}));
jest.mock('../Soroban/SorobanService', () => ({
  SorobanService: jest.fn().mockImplementation(() => ({
    getRoyaltyPayoutEvents: (...args: unknown[]) => mockGetRoyaltyPayoutEvents(...args),
  })),
}));

import { In } from 'typeorm';
import { RoyaltyPayoutStatus } from '../../entities/RoyaltyPayout';
import type { RoyaltyPayoutEvent } from '../../types';
import {
  RoyaltyPayoutDryRunService,
  type DryRunPayout,
} from '../RoyaltyPayoutDryRunService';

const payoutRepo = { findBy: jest.fn(), save: jest.fn(), update: jest.fn(), delete: jest.fn() };

function payout(
  saleEventId: string,
  grossAmount: string,
  expectedSplits: DryRunPayout['expectedSplits'],
  heldUntilVerified = false,
): DryRunPayout {
  return {
    saleEventId,
    grossAmount,
    expectedSplits,
    heldUntilVerified,
    status: RoyaltyPayoutStatus.PENDING,
  };
}

function event(
  saleEventId: string,
  recipientPublicKey: string,
  amountStroops: string,
): RoyaltyPayoutEvent {
  return {
    saleEventId,
    recipientPublicKey,
    amountStroops,
    onChainEventId: `${saleEventId}-${recipientPublicKey}`,
  };
}

describe('RoyaltyPayoutDryRunService.generateReport (#1064)', () => {
  let service: RoyaltyPayoutDryRunService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDataSource.getRepository.mockReturnValue(payoutRepo);
    service = new RoyaltyPayoutDryRunService();
  });

  it('compares ledger splits with chain events and reports totals without writing', async () => {
    const payouts = [
      payout('sale-1', '100', [
        { recipientPublicKey: 'GA', expectedAmount: '60' },
        { recipientPublicKey: 'GB', expectedAmount: '40' },
      ]),
      payout('sale-2', '50', [{ recipientPublicKey: 'GA', expectedAmount: '50' }], true),
    ];
    payoutRepo.findBy.mockResolvedValue(payouts);
    mockGetRoyaltyPayoutEvents.mockResolvedValue([
      event('sale-1', 'GA', '60'),
      event('sale-1', 'GB', '39'),
    ]);

    const report = await service.generateReport();

    expect(report).toMatchObject({
      mode: 'dry-run',
      checked: 2,
      wouldReconcile: 0,
      wouldFlagDiscrepancy: 2,
      totalGrossStroops: '150',
      expectedToPay: [
        { recipientPublicKey: 'GA', amountStroops: '110' },
        { recipientPublicKey: 'GB', amountStroops: '40' },
      ],
      heldCount: 1,
      written: false,
      discrepancies: [
        {
          saleEventId: 'sale-1',
          recipientPublicKey: 'GB',
          expectedAmount: '40',
          actualAmount: '39',
        },
        {
          saleEventId: 'sale-2',
          recipientPublicKey: 'GA',
          expectedAmount: '50',
          actualAmount: null,
        },
      ],
    });
    expect(report.ranAt).toEqual(expect.any(String));
    expect(payoutRepo.findBy).toHaveBeenCalledWith({
      status: In([RoyaltyPayoutStatus.PENDING, RoyaltyPayoutStatus.DISCREPANCY]),
    });
    expect(mockGetRoyaltyPayoutEvents).toHaveBeenCalledWith('royalty-contract', [
      'sale-1',
      'sale-2',
    ]);
    expect(payoutRepo.save).not.toHaveBeenCalled();
    expect(payoutRepo.update).not.toHaveBeenCalled();
    expect(payoutRepo.delete).not.toHaveBeenCalled();
  });

  it('returns an empty report and still queries the chain with no sale IDs', async () => {
    payoutRepo.findBy.mockResolvedValue([]);
    mockGetRoyaltyPayoutEvents.mockResolvedValue([]);

    await expect(service.generateReport()).resolves.toMatchObject({
      checked: 0,
      wouldReconcile: 0,
      wouldFlagDiscrepancy: 0,
      discrepancies: [],
      totalGrossStroops: '0',
      expectedToPay: [],
      heldCount: 0,
      written: false,
    });
    expect(mockGetRoyaltyPayoutEvents).toHaveBeenCalledWith('royalty-contract', []);
  });

  it('aggregates large stroop amounts as integers and sorts recipients', async () => {
    payoutRepo.findBy.mockResolvedValue([
      payout('sale-1', '9007199254740993', [
        { recipientPublicKey: 'GZ', expectedAmount: '9007199254740993' },
        { recipientPublicKey: 'GA', expectedAmount: '1' },
      ]),
      payout('sale-2', '2', [{ recipientPublicKey: 'GA', expectedAmount: '2' }]),
    ]);
    mockGetRoyaltyPayoutEvents.mockResolvedValue([]);

    const report = await service.generateReport();

    expect(report.totalGrossStroops).toBe('9007199254740995');
    expect(report.expectedToPay).toEqual([
      { recipientPublicKey: 'GA', amountStroops: '3' },
      { recipientPublicKey: 'GZ', amountStroops: '9007199254740993' },
    ]);
    expect(report.discrepancies).toHaveLength(3);
  });

  it('propagates ledger query failures without contacting Soroban', async () => {
    const databaseError = new Error('payout query failed');
    payoutRepo.findBy.mockRejectedValue(databaseError);

    await expect(service.generateReport()).rejects.toBe(databaseError);
    expect(mockGetRoyaltyPayoutEvents).not.toHaveBeenCalled();
  });

  it('propagates Soroban failures after reading the ledger', async () => {
    const rpcError = new Error('Soroban unavailable');
    payoutRepo.findBy.mockResolvedValue([
      payout('sale-1', '10', [{ recipientPublicKey: 'GA', expectedAmount: '10' }]),
    ]);
    mockGetRoyaltyPayoutEvents.mockRejectedValue(rpcError);

    await expect(service.generateReport()).rejects.toBe(rpcError);
  });
});
