jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { warn: jest.fn(), error: jest.fn() },
}));

import AppDataSource from '../../config/db';
import { IndexedEvent } from '../../entities/IndexedEvent';
import { TransactionLog } from '../../entities/TransactionLog';
import { OnChainReconciliationService } from '../OnChainReconciliationService';

const mockLogQueryBuilder = {
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  getMany: jest.fn(),
};
const mockEventQueryBuilder = {
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  getMany: jest.fn(),
};
const mockLogRepo = { createQueryBuilder: jest.fn(() => mockLogQueryBuilder) };
const mockEventRepo = { createQueryBuilder: jest.fn(() => mockEventQueryBuilder) };

function makeLog(overrides: Partial<TransactionLog> = {}): TransactionLog {
  return {
    id: 'log-1',
    txHash: 'tx-1',
    action: 'MINT',
    user_id: 'user-1',
    userId: 'user-1',
    description: 'Submitted successfully',
    createdAt: new Date('2026-12-20T12:00:00Z'),
    ...overrides,
  } as TransactionLog;
}

function makeEvent(overrides: Partial<IndexedEvent> = {}): IndexedEvent {
  return {
    id: 'event-1',
    txHash: 'tx-1',
    eventType: 'SongMinted',
    contractType: 'song',
    address: 'GABC',
    createdAt: new Date('2026-12-20T12:00:00Z'),
    ...overrides,
  } as IndexedEvent;
}

let service: OnChainReconciliationService;

beforeEach(() => {
  jest.clearAllMocks();
  mockLogQueryBuilder.getMany.mockResolvedValue([]);
  mockEventQueryBuilder.getMany.mockResolvedValue([]);
  (AppDataSource.getRepository as jest.Mock).mockImplementation((entity: unknown) => {
    if (entity === TransactionLog) return mockLogRepo;
    if (entity === IndexedEvent) return mockEventRepo;
    throw new Error('unexpected repository');
  });
  service = new OnChainReconciliationService();
});

describe('OnChainReconciliationService.isLogMarkedFailed', () => {
  const isLogMarkedFailed = (log: TransactionLog) =>
    (service as any).isLogMarkedFailed(log) as boolean;

  it.each([
    ['failure in action', makeLog({ action: 'PAYMENT_FAILED' }), true],
    ['timeout in description', makeLog({ action: 'PAYMENT', description: 'Timed out' }), true],
    ['case-insensitive rejection', makeLog({ action: 'REJECTED' }), true],
    ['successful transaction', makeLog({ action: 'PAYMENT', description: 'Confirmed' }), false],
  ])('detects %s', (_label, log, expected) => {
    expect(isLogMarkedFailed(log)).toBe(expected);
  });
});

describe('OnChainReconciliationService.evaluateLog', () => {
  const evaluateLog = (log: TransactionLog, events?: IndexedEvent[]) =>
    (service as any).evaluateLog(log, events) as {
      matched: boolean;
      mismatch?: { type: string; txHash: string };
    };

  it('marks a log without events as missing on-chain', () => {
    expect(evaluateLog(makeLog())).toMatchObject({
      matched: false,
      mismatch: { type: 'MISSING_ON_CHAIN', txHash: 'tx-1', transactionLogId: 'log-1' },
    });
  });

  it('reports a status mismatch when a failed log has a landed event', () => {
    expect(evaluateLog(makeLog({ action: 'MINT_FAILED' }), [makeEvent()])).toMatchObject({
      matched: false,
      mismatch: { type: 'STATUS_MISMATCH', indexedEventId: 'event-1' },
    });
  });

  it('matches a successful log with at least one event', () => {
    expect(evaluateLog(makeLog(), [makeEvent()])).toEqual({ matched: true });
  });
});

describe('OnChainReconciliationService.evaluateUntrackedEvent', () => {
  const evaluateUntrackedEvent = (event: IndexedEvent, logExists: boolean) =>
    (service as any).evaluateUntrackedEvent(event, logExists) as
      | { type: string; txHash: string }
      | null;

  it('reports an event without a backend log', () => {
    expect(evaluateUntrackedEvent(makeEvent(), false)).toMatchObject({
      type: 'UNTRACKED_ON_CHAIN',
      txHash: 'tx-1',
    });
  });

  it('ignores tracked events and events without transaction hashes', () => {
    expect(evaluateUntrackedEvent(makeEvent(), true)).toBeNull();
    expect(evaluateUntrackedEvent(makeEvent({ txHash: undefined }), false)).toBeNull();
  });
});

describe('OnChainReconciliationService.reconcile', () => {
  it('counts matches and collects missing, drifted, and untracked records', async () => {
    mockLogQueryBuilder.getMany.mockResolvedValue([
      makeLog({ id: 'matched-log', txHash: 'matched', action: 'MINT' }),
      makeLog({ id: 'failed-log', txHash: 'failed', action: 'MINT_FAILED' }),
      makeLog({ id: 'missing-log', txHash: 'missing', action: 'MINT' }),
    ]);
    mockEventQueryBuilder.getMany.mockResolvedValue([
      makeEvent({ id: 'matched-event', txHash: 'matched' }),
      makeEvent({ id: 'failed-event', txHash: 'failed' }),
      makeEvent({ id: 'orphan-event', txHash: 'orphan' }),
    ]);

    const report = await service.reconcile(12);

    expect(report).toMatchObject({
      scannedLogs: 3,
      scannedEvents: 3,
      matched: 1,
      mismatches: [
        { type: 'STATUS_MISMATCH', txHash: 'failed' },
        { type: 'MISSING_ON_CHAIN', txHash: 'missing' },
        { type: 'UNTRACKED_ON_CHAIN', txHash: 'orphan' },
      ],
    });
    expect(Date.parse(report.timestamp)).not.toBeNaN();
    expect(mockLogQueryBuilder.andWhere).toHaveBeenCalledWith(
      'log.createdAt >= :sinceDate',
      expect.objectContaining({ sinceDate: expect.any(Date) }),
    );
    expect(mockEventQueryBuilder.andWhere).toHaveBeenCalledWith(
      'event.createdAt >= :sinceDate',
      expect.objectContaining({ sinceDate: expect.any(Date) }),
    );
  });

  it('returns an empty report when there is nothing to scan', async () => {
    await expect(service.reconcile()).resolves.toMatchObject({
      scannedLogs: 0,
      scannedEvents: 0,
      matched: 0,
      mismatches: [],
    });
  });

  it('propagates repository failures', async () => {
    mockLogQueryBuilder.getMany.mockRejectedValue(new Error('database unavailable'));

    await expect(service.reconcile()).rejects.toThrow('database unavailable');
    expect(mockEventQueryBuilder.getMany).not.toHaveBeenCalled();
  });
});
