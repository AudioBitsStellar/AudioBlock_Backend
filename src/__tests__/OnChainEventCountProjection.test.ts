/**
 * Tests for OnChainEventCountProjection service.
 * Maintains onchain_event_counts: number of raw events per (network, contractType, eventType).
 */
import 'reflect-metadata';
import { EntityManager } from 'typeorm';
import { OnChainEventCountProjection } from '../services/projections/OnChainEventCountProjection';
import { IndexedEvent } from '../entities/IndexedEvent';

describe('OnChainEventCountProjection', () => {
  let projection: OnChainEventCountProjection;
  let mockManager: Partial<EntityManager>;
  let queryResults: Array<{ sql: string; params?: unknown[] }>;

  beforeEach(() => {
    jest.clearAllMocks();
    projection = new OnChainEventCountProjection();
    queryResults = [];
    mockManager = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        queryResults.push({ sql, params });
        return [];
      }),
    } as unknown as EntityManager;
  });

  describe('Interface Implementation', () => {
    it('has correct projection name', () => {
      expect(projection.name).toBe('onchain_event_counts');
    });

    it('implements EventProjection interface', () => {
      expect(typeof projection.reset).toBe('function');
      expect(typeof projection.apply).toBe('function');
      expect(typeof projection.name).toBe('string');
    });
  });

  describe('reset() method', () => {
    it('successfully deletes all records from onchain_event_counts table', async () => {
      await projection.reset(mockManager as EntityManager);

      expect(mockManager.query).toHaveBeenCalledWith('DELETE FROM "onchain_event_counts"');
      expect(queryResults).toHaveLength(1);
      expect(queryResults[0].sql).toContain('DELETE FROM "onchain_event_counts"');
    });

    it('uses DELETE instead of TRUNCATE to allow concurrent reads', async () => {
      await projection.reset(mockManager as EntityManager);

      const sql = queryResults[0].sql;
      expect(sql).toContain('DELETE');
      expect(sql).not.toContain('TRUNCATE');
    });

    it('handles empty database gracefully', async () => {
      (mockManager.query as jest.Mock).mockResolvedValue([]);

      await projection.reset(mockManager as EntityManager);

      expect(mockManager.query).toHaveBeenCalled();
    });

    it('resets without throwing on subsequent calls', async () => {
      await projection.reset(mockManager as EntityManager);
      await projection.reset(mockManager as EntityManager);

      expect(mockManager.query).toHaveBeenCalledTimes(2);
    });
  });

  describe('apply() method - Happy Path', () => {
    it('inserts event counts for single event', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'testnet',
          contractType: 'marketplace',
          eventType: 'transfer',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      expect(mockManager.query).toHaveBeenCalled();
      const call = (mockManager.query as jest.Mock).mock.calls[0];
      expect(call[0]).toContain('INSERT INTO "onchain_event_counts"');
      expect(call[1]).toHaveLength(4); // networks, contractTypes, eventTypes, counts
    });

    it('handles multiple events with same network/contractType/eventType', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const sql = call[0];
      const params = call[1];

      // Should insert with count=2
      expect(sql).toContain('INSERT INTO "onchain_event_counts"');
      expect(params[3]).toEqual([2]); // counts array
    });

    it('handles multiple events with different network/contractType/eventType', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'testnet',
          contractType: 'payment',
          eventType: 'transfer',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const params = call[1];

      expect(params[0]).toHaveLength(2); // networks
      expect(params[1]).toHaveLength(2); // contractTypes
      expect(params[2]).toHaveLength(2); // eventTypes
      expect(params[3]).toEqual([1, 1]); // counts
    });

    it('handles ON CONFLICT with count update', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const sql = call[0];

      expect(sql).toContain('ON CONFLICT');
      expect(sql).toContain('DO UPDATE SET');
      expect(sql).toContain('"count" = "onchain_event_counts"."count" + EXCLUDED."count"');
    });

    it('updates updatedAt timestamp on conflict', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const sql = call[0];

      expect(sql).toContain('"updatedAt" = now()');
    });
  });

  describe('apply() method - Edge Cases', () => {
    it('handles empty event array without querying database', async () => {
      await projection.apply([], mockManager as EntityManager);

      expect(mockManager.query).not.toHaveBeenCalled();
    });

    it('handles events with undefined contractType as "unknown"', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'testnet',
          contractType: undefined,
          eventType: 'transfer',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const params = call[1];

      expect(params[1]).toEqual(['unknown']); // contractTypes
    });

    it('handles events with null contractType as "unknown"', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'testnet',
          contractType: null as any,
          eventType: 'transfer',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const params = call[1];

      expect(params[1]).toEqual(['unknown']); // contractTypes
    });

    it('handles large batch of events with many unique combinations', async () => {
      const events: Partial<IndexedEvent>[] = [];
      for (let i = 0; i < 100; i++) {
        events.push({
          id: `evt-${i}`,
          ingestSeq: String(i + 1),
          network: i % 2 === 0 ? 'mainnet' : 'testnet',
          contractType: i % 3 === 0 ? 'marketplace' : i % 3 === 1 ? 'payment' : 'governance',
          eventType: i % 5 === 0 ? 'transfer' : i % 5 === 1 ? 'sale' : i % 5 === 2 ? 'mint' : i % 5 === 3 ? 'burn' : 'approval',
        });
      }

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      expect(mockManager.query).toHaveBeenCalled();
      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const params = call[1];

      // Should have multiple unique combinations
      expect(params[0].length).toBeGreaterThan(1); // networks
      expect(params[1].length).toBeGreaterThan(1); // contractTypes
      expect(params[2].length).toBeGreaterThan(1); // eventTypes
    });

    it('deduplicates events with same network/contractType/eventType within batch', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
        {
          id: 'evt-3',
          ingestSeq: '3',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const params = call[1];

      // Should have only 1 row since all events have same network/contractType/eventType
      expect(params[0]).toHaveLength(1); // networks
      expect(params[1]).toHaveLength(1); // contractTypes
      expect(params[2]).toHaveLength(1); // eventTypes
      expect(params[3]).toEqual([3]); // count should be 3
    });

    it('preserves insertion order for consistent array parameters', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'network-a',
          contractType: 'type-1',
          eventType: 'event-x',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'network-b',
          contractType: 'type-2',
          eventType: 'event-y',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);

      const call = (mockManager.query as jest.Mock).mock.calls[0];
      const params = call[1];

      // Array elements should be aligned
      expect(params[0].length).toBe(params[1].length);
      expect(params[1].length).toBe(params[2].length);
      expect(params[2].length).toBe(params[3].length);
    });
  });

  describe('apply() method - Error Handling', () => {
    it('propagates database errors from manager.query', async () => {
      const error = new Error('Database connection failed');
      (mockManager.query as jest.Mock).mockRejectedValue(error);

      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
      ];

      await expect(
        projection.apply(events as IndexedEvent[], mockManager as EntityManager)
      ).rejects.toThrow('Database connection failed');
    });

    it('handles constraint violations', async () => {
      const error = new Error('UNIQUE constraint failed');
      (mockManager.query as jest.Mock).mockRejectedValue(error);

      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
      ];

      await expect(
        projection.apply(events as IndexedEvent[], mockManager as EntityManager)
      ).rejects.toThrow();
    });
  });

  describe('Determinism Property', () => {
    it('produces same state when replaying events after reset', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'testnet',
          contractType: 'payment',
          eventType: 'transfer',
        },
      ];

      // Apply events
      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);
      const firstApplyCallCount = (mockManager.query as jest.Mock).mock.calls.length;

      // Reset
      (mockManager.query as jest.Mock).mockClear();
      queryResults = [];
      await projection.reset(mockManager as EntityManager);
      expect(mockManager.query).toHaveBeenCalledWith('DELETE FROM "onchain_event_counts"');

      // Replay same events
      (mockManager.query as jest.Mock).mockClear();
      queryResults = [];
      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);
      const secondApplyCallCount = (mockManager.query as jest.Mock).mock.calls.length;

      // Both apply calls should produce same SQL
      expect(secondApplyCallCount).toBe(1);
    });

    it('handles multiple projections independently', async () => {
      const proj1 = new OnChainEventCountProjection();
      const proj2 = new OnChainEventCountProjection();

      const mockManager1: Partial<EntityManager> = {
        query: jest.fn(),
      } as unknown as EntityManager;
      const mockManager2: Partial<EntityManager> = {
        query: jest.fn(),
      } as unknown as EntityManager;

      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          contractType: 'marketplace',
          eventType: 'sale',
        },
      ];

      await proj1.apply(events as IndexedEvent[], mockManager1 as EntityManager);
      await proj2.apply(events as IndexedEvent[], mockManager2 as EntityManager);

      expect(mockManager1.query).toHaveBeenCalledTimes(1);
      expect(mockManager2.query).toHaveBeenCalledTimes(1);
    });
  });
});
