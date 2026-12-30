import 'reflect-metadata';

const mockDataSource = { getRepository: jest.fn() };
const mockGetRoyaltyPayoutEvents = jest.fn();
const mockAssertRecipientsCleared = jest.fn();
const mockIsArtistVerified = jest.fn();
const mockCreateNotification = jest.fn();
const mockRoyaltiesPaidInc = jest.fn();
const mockLoggerWarn = jest.fn();

jest.mock('../../config/db', () => ({ __esModule: true, default: mockDataSource }));
jest.mock('../../config/soroban', () => ({
  getSorobanNetwork: jest.fn(() => 'testnet'),
  SorobanContracts: { royalty: 'royalty-contract' },
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { warn: (...args: unknown[]) => mockLoggerWarn(...args) },
}));
jest.mock('../Soroban/SorobanService', () => ({
  SorobanService: jest.fn().mockImplementation(() => ({
    getRoyaltyPayoutEvents: (...args: unknown[]) => mockGetRoyaltyPayoutEvents(...args),
  })),
}));
jest.mock('../NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    create: (...args: unknown[]) => mockCreateNotification(...args),
  })),
}));
jest.mock('../PayoutEligibilityService', () => ({
  PayoutEligibilityService: { isArtistVerified: (...args: unknown[]) => mockIsArtistVerified(...args) },
}));
jest.mock('../Compliance/SanctionsScreeningService', () => ({
  SanctionsScreeningService: jest.fn().mockImplementation(() => ({
    assertRecipientsCleared: (...args: unknown[]) => mockAssertRecipientsCleared(...args),
  })),
}));
jest.mock('../MetricsService', () => ({
  royaltiesPaidTotal: { inc: (...args: unknown[]) => mockRoyaltiesPaidInc(...args) },
}));

import { In } from 'typeorm';
import { RoyaltyPayout, RoyaltyPayoutStatus } from '../../entities/RoyaltyPayout';
import { CollaboratorStatus, SongCollaborator } from '../../entities/SongCollaborator';
import { User } from '../../entities/User';
import type { RoyaltyPayoutEvent } from '../../types';
import { RoyaltyPayoutService, type CreateRoyaltyPayoutInput } from '../RoyaltyPayoutService';

const payoutRepo = {
  create: jest.fn((value: unknown) => value),
  save: jest.fn(),
  findBy: jest.fn(),
};
const collaboratorRepo = { find: jest.fn() };
const userRepo = { findBy: jest.fn() };

mockDataSource.getRepository.mockImplementation((entity: unknown) => {
  if (entity === RoyaltyPayout) return payoutRepo;
  if (entity === SongCollaborator) return collaboratorRepo;
  if (entity === User) return userRepo;
  throw new Error('Unexpected repository');
});

function input(overrides: Partial<CreateRoyaltyPayoutInput> = {}): CreateRoyaltyPayoutInput {
  return {
    saleEventId: 'sale-1',
    grossAmount: '10000',
    expectedSplits: [
      { recipientPublicKey: 'GA', shareBps: 6000, expectedAmount: '6000' },
      { recipientPublicKey: 'GB', shareBps: 4000, expectedAmount: '4000' },
    ],
    artistId: 'artist-1',
    songId: 'song-1',
    ...overrides,
  };
}

function payout(overrides: Partial<RoyaltyPayout> = {}): RoyaltyPayout {
  return {
    id: 'payout-1',
    saleEventId: 'sale-1',
    status: RoyaltyPayoutStatus.PENDING,
    grossAmount: '10000',
    expectedSplits: [{ recipientPublicKey: 'GA', shareBps: 10000, expectedAmount: '10000' }],
    heldUntilVerified: false,
    ...overrides,
  } as RoyaltyPayout;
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

describe('RoyaltyPayoutService (#1065)', () => {
  let service: RoyaltyPayoutService;

  beforeEach(() => {
    jest.clearAllMocks();
    payoutRepo.create.mockImplementation((value: unknown) => value);
    payoutRepo.save.mockResolvedValue(undefined);
    payoutRepo.findBy.mockResolvedValue([]);
    collaboratorRepo.find.mockResolvedValue([]);
    userRepo.findBy.mockResolvedValue([]);
    mockAssertRecipientsCleared.mockResolvedValue(undefined);
    mockIsArtistVerified.mockResolvedValue(true);
    mockCreateNotification.mockResolvedValue(undefined);
    mockGetRoyaltyPayoutEvents.mockResolvedValue([]);
    service = new RoyaltyPayoutService();
  });

  describe('buildSplitsFromCollaborators', () => {
    it('converts active collaborator shares to integer stroops and basis points', async () => {
      collaboratorRepo.find.mockResolvedValue([
        { userId: 'user-1', royaltyShare: 60, status: CollaboratorStatus.ACTIVE },
        { userId: 'user-2', royaltyShare: 40, status: CollaboratorStatus.ACTIVE },
        { userId: 'user-3', royaltyShare: 10, status: CollaboratorStatus.ACTIVE },
      ]);
      userRepo.findBy.mockResolvedValue([
        { id: 'user-1', stellarPublicKey: 'GA' },
        { id: 'user-2', stellarPublicKey: 'GB' },
        { id: 'user-3', stellarPublicKey: null },
      ]);

      await expect(service.buildSplitsFromCollaborators('song-1', '10001')).resolves.toEqual([
        { recipientPublicKey: 'GA', shareBps: 6000, expectedAmount: '6000' },
        { recipientPublicKey: 'GB', shareBps: 4000, expectedAmount: '4000' },
      ]);
      expect(collaboratorRepo.find).toHaveBeenCalledWith({
        where: { songId: 'song-1', status: CollaboratorStatus.ACTIVE },
      });
      expect(userRepo.findBy).toHaveBeenCalledWith({ id: In(['user-1', 'user-2', 'user-3']) });
    });

    it('returns no splits without looking up users when there are no active collaborators', async () => {
      collaboratorRepo.find.mockResolvedValue([]);

      await expect(service.buildSplitsFromCollaborators('song-empty', '10')).resolves.toEqual([]);
      expect(userRepo.findBy).not.toHaveBeenCalled();
    });

    it('propagates invalid stroop amounts and repository failures', async () => {
      collaboratorRepo.find.mockResolvedValue([{ userId: 'user-1', royaltyShare: 100 }]);
      userRepo.findBy.mockResolvedValue([{ id: 'user-1', stellarPublicKey: 'GA' }]);
      await expect(service.buildSplitsFromCollaborators('song-1', '1.5')).rejects.toThrow(
        SyntaxError,
      );

      const lookupError = new Error('collaborator query failed');
      collaboratorRepo.find.mockRejectedValue(lookupError);
      await expect(service.buildSplitsFromCollaborators('song-1', '100')).rejects.toBe(
        lookupError,
      );
    });
  });

  describe('recordExpectedPayout', () => {
    it('screens recipients, stores a verified artist payout and notifies the artist', async () => {
      const recorded = input();
      const persisted = { id: 'payout-1', ...recorded };
      payoutRepo.create.mockReturnValue(persisted);

      await expect(service.recordExpectedPayout(recorded)).resolves.toBe(persisted);

      expect(mockAssertRecipientsCleared).toHaveBeenCalledWith(['GA', 'GB']);
      expect(mockIsArtistVerified).toHaveBeenCalledWith('artist-1');
      expect(payoutRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          saleEventId: 'sale-1',
          chainNetwork: 'testnet',
          artist_id: 'artist-1',
          currency: 'stroops',
          status: RoyaltyPayoutStatus.PENDING,
          heldUntilVerified: false,
        }),
      );
      expect(payoutRepo.save).toHaveBeenCalledWith(persisted);
      expect(mockRoyaltiesPaidInc).toHaveBeenCalledTimes(1);
      expect(mockCreateNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'artist-1',
          type: 'royalty_payout',
          title: 'Royalty payout recorded',
        }),
      );
    });

    it('holds an unverified artist payout, but does not check verification without an artist', async () => {
      mockIsArtistVerified.mockResolvedValue(false);
      await service.recordExpectedPayout(input({ expectedSplits: [] }));
      expect(payoutRepo.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ heldUntilVerified: true }),
      );
      expect(mockCreateNotification).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: 'Royalty payout on hold' }),
      );

      mockIsArtistVerified.mockClear();
      await service.recordExpectedPayout(input({ artistId: undefined, expectedSplits: [] }));
      expect(mockIsArtistVerified).not.toHaveBeenCalled();
      expect(mockCreateNotification).toHaveBeenCalledTimes(1);
    });

    it('does not persist or count a payout when screening fails', async () => {
      const screeningError = new Error('recipient is blocked');
      mockAssertRecipientsCleared.mockRejectedValue(screeningError);

      await expect(service.recordExpectedPayout(input())).rejects.toBe(screeningError);
      expect(payoutRepo.create).not.toHaveBeenCalled();
      expect(payoutRepo.save).not.toHaveBeenCalled();
      expect(mockRoyaltiesPaidInc).not.toHaveBeenCalled();
    });

    it('propagates persistence errors and does not report a recorded payout', async () => {
      const databaseError = new Error('payout save failed');
      payoutRepo.save.mockRejectedValue(databaseError);

      await expect(service.recordExpectedPayout(input())).rejects.toBe(databaseError);
      expect(mockRoyaltiesPaidInc).not.toHaveBeenCalled();
      expect(mockCreateNotification).not.toHaveBeenCalled();
    });
  });

  describe('notifyArtistOfPayout', () => {
    it('skips notification without an artist and swallows notification errors for an artist', async () => {
      await (service as any).notifyArtistOfPayout(input({ artistId: undefined }), false);
      expect(mockCreateNotification).not.toHaveBeenCalled();

      const notificationError = new Error('notification unavailable');
      mockCreateNotification.mockRejectedValue(notificationError);
      await expect((service as any).notifyArtistOfPayout(input(), true)).resolves.toBeUndefined();
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        { err: notificationError, artistId: 'artist-1' },
        'Failed to create royalty payout notification',
      );
    });
  });

  describe('reconcilePendingPayouts', () => {
    it('returns an empty result without contacting Soroban when there is no work', async () => {
      payoutRepo.findBy.mockResolvedValue([]);

      await expect(service.reconcilePendingPayouts()).resolves.toEqual({
        reconciled: [],
        discrepancies: [],
      });
      expect(mockGetRoyaltyPayoutEvents).not.toHaveBeenCalled();
      expect(payoutRepo.save).not.toHaveBeenCalled();
    });

    it('fetches chain events and reconciles each pending payout', async () => {
      const pending = payout();
      payoutRepo.findBy
        .mockResolvedValueOnce([pending])
        .mockResolvedValueOnce([pending]);
      payoutRepo.save.mockImplementation(async (value: RoyaltyPayout) => value);
      mockGetRoyaltyPayoutEvents.mockResolvedValue([event('sale-1', 'GA', '10000')]);

      const result = await service.reconcilePendingPayouts();

      expect(mockGetRoyaltyPayoutEvents).toHaveBeenCalledWith('royalty-contract', ['sale-1']);
      expect(result).toEqual({ reconciled: [pending], discrepancies: [] });
      expect(pending.status).toBe(RoyaltyPayoutStatus.RECONCILED);
      expect(payoutRepo.save).toHaveBeenCalledWith(pending);
    });

    it('propagates ledger and Soroban errors', async () => {
      const databaseError = new Error('pending payout query failed');
      payoutRepo.findBy.mockRejectedValue(databaseError);
      await expect(service.reconcilePendingPayouts()).rejects.toBe(databaseError);
      expect(mockGetRoyaltyPayoutEvents).not.toHaveBeenCalled();

      payoutRepo.findBy.mockResolvedValue([payout()]);
      const rpcError = new Error('Soroban unavailable');
      mockGetRoyaltyPayoutEvents.mockRejectedValue(rpcError);
      await expect(service.reconcilePendingPayouts()).rejects.toBe(rpcError);
    });
  });
});
