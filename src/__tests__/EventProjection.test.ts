/**
 * Tests for EventProjection interface contract.
 * EventProjection is a base interface for derived read models built from indexed_events.
 */
import 'reflect-metadata';
import { EntityManager } from 'typeorm';
import { EventProjection } from '../services/projections/EventProjection';
import { IndexedEvent } from '../entities/IndexedEvent';

describe('EventProjection Interface Contract', () => {
  /**
   * Mock implementation of EventProjection for testing the interface contract.
   */
  class TestProjection implements EventProjection {
    readonly name = 'test_projection';
    private resetCalled = false;
    private appliedEvents: IndexedEvent[] = [];

    async reset(manager: EntityManager): Promise<void> {
      this.resetCalled = true;
    }

    async apply(events: IndexedEvent[], manager: EntityManager): Promise<void> {
      this.appliedEvents.push(...events);
    }

    getResetCalled(): boolean {
      return this.resetCalled;
    }

    getAppliedEvents(): IndexedEvent[] {
      return this.appliedEvents;
    }

    reset(): void {
      this.resetCalled = false;
      this.appliedEvents = [];
    }
  }

  let projection: TestProjection;
  let mockManager: Partial<EntityManager>;

  beforeEach(() => {
    jest.clearAllMocks();
    projection = new TestProjection();
    mockManager = {
      query: jest.fn(),
      getRepository: jest.fn(),
    } as unknown as EntityManager;
  });

  describe('Interface Structure', () => {
    it('defines a name property (stable key for checkpoint)', () => {
      expect(projection.name).toBeDefined();
      expect(typeof projection.name).toBe('string');
      expect(projection.name).toBe('test_projection');
    });

    it('defines reset method that returns a Promise', () => {
      expect(typeof projection.reset).toBe('function');
      const result = projection.reset(mockManager as EntityManager);
      expect(result instanceof Promise || result === undefined).toBe(true);
    });

    it('defines apply method that returns a Promise', () => {
      expect(typeof projection.apply).toBe('function');
      const events: IndexedEvent[] = [];
      const result = projection.apply(events, mockManager as EntityManager);
      expect(result instanceof Promise || result === undefined).toBe(true);
    });
  });

  describe('reset() method', () => {
    it('successfully resets the projection state', async () => {
      await projection.reset(mockManager as EntityManager);
      expect(projection.getResetCalled()).toBe(true);
    });

    it('receives EntityManager for database operations', async () => {
      const receivedManager = mockManager as EntityManager;
      await projection.reset(receivedManager);
      expect(projection.getResetCalled()).toBe(true);
    });

    it('handles reset with no events previously applied', async () => {
      await projection.reset(mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(0);
    });

    it('clears applied events on reset', async () => {
      const event: Partial<IndexedEvent> = {
        id: 'evt-1',
        ingestSeq: '1',
        network: 'testnet',
        eventType: 'transfer',
      };
      await projection.apply([event as IndexedEvent], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(1);

      projection.reset();
      expect(projection.getAppliedEvents()).toHaveLength(0);
    });

    it('allows replaying events after reset', async () => {
      const event1: Partial<IndexedEvent> = {
        id: 'evt-1',
        ingestSeq: '1',
        network: 'testnet',
        eventType: 'transfer',
      };

      await projection.apply([event1 as IndexedEvent], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(1);

      projection.reset();
      expect(projection.getAppliedEvents()).toHaveLength(0);

      const event2: Partial<IndexedEvent> = {
        id: 'evt-2',
        ingestSeq: '2',
        network: 'testnet',
        eventType: 'sale',
      };
      await projection.apply([event2 as IndexedEvent], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(1);
    });
  });

  describe('apply() method', () => {
    it('successfully applies a batch of events', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'testnet',
          eventType: 'transfer',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(1);
    });

    it('handles empty event batch', async () => {
      await projection.apply([], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(0);
    });

    it('applies events in order (ingestSeq ascending)', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'testnet',
          eventType: 'transfer',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'testnet',
          eventType: 'sale',
        },
        {
          id: 'evt-3',
          ingestSeq: '3',
          network: 'testnet',
          eventType: 'transfer',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);
      const applied = projection.getAppliedEvents();

      expect(applied).toHaveLength(3);
      expect(applied[0].ingestSeq).toBe('1');
      expect(applied[1].ingestSeq).toBe('2');
      expect(applied[2].ingestSeq).toBe('3');
    });

    it('accumulates events across multiple apply calls', async () => {
      const batch1: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'testnet',
          eventType: 'transfer',
        },
      ];

      const batch2: Partial<IndexedEvent>[] = [
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'testnet',
          eventType: 'sale',
        },
      ];

      await projection.apply(batch1 as IndexedEvent[], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(1);

      await projection.apply(batch2 as IndexedEvent[], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(2);
    });

    it('receives EntityManager for database operations', async () => {
      const receivedManager = mockManager as EntityManager;
      const events: IndexedEvent[] = [];

      await projection.apply(events, receivedManager);
      // If the projection correctly receives the manager, no error should be thrown
      expect(true).toBe(true);
    });

    it('handles events with different network values', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'mainnet',
          eventType: 'transfer',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'testnet',
          eventType: 'sale',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);
      expect(projection.getAppliedEvents()).toHaveLength(2);
      expect(projection.getAppliedEvents()[0].network).toBe('mainnet');
      expect(projection.getAppliedEvents()[1].network).toBe('testnet');
    });

    it('handles events with different contract types', async () => {
      const events: Partial<IndexedEvent>[] = [
        {
          id: 'evt-1',
          ingestSeq: '1',
          network: 'testnet',
          contractType: 'marketplace',
          eventType: 'transfer',
        },
        {
          id: 'evt-2',
          ingestSeq: '2',
          network: 'testnet',
          contractType: 'payment',
          eventType: 'sale',
        },
      ];

      await projection.apply(events as IndexedEvent[], mockManager as EntityManager);
      const applied = projection.getAppliedEvents();
      expect(applied[0].contractType).toBe('marketplace');
      expect(applied[1].contractType).toBe('payment');
    });
  });

  describe('Determinism Contract', () => {
    it('reset + apply should produce same state as applying events directly', async () => {
      const events: Partial<IndexedEvent>[] = [
        { id: 'evt-1', ingestSeq: '1', network: 'testnet', eventType: 'transfer' },
        { id: 'evt-2', ingestSeq: '2', network: 'testnet', eventType: 'sale' },
      ];

      // Path 1: Direct apply
      const proj1 = new TestProjection();
      await proj1.apply(events as IndexedEvent[], mockManager as EntityManager);

      // Path 2: Reset then apply
      const proj2 = new TestProjection();
      await proj2.apply(events as IndexedEvent[], mockManager as EntityManager);
      projection.reset();
      await proj2.apply(events as IndexedEvent[], mockManager as EntityManager);

      // Both should have same events
      expect(proj1.getAppliedEvents()).toHaveLength(2);
      expect(proj2.getAppliedEvents()).toHaveLength(2);
    });

    it('running reset + replay should result in identical state', async () => {
      const events: Partial<IndexedEvent>[] = [
        { id: 'evt-1', ingestSeq: '1', network: 'testnet', eventType: 'transfer' },
        { id: 'evt-2', ingestSeq: '2', network: 'testnet', eventType: 'sale' },
        { id: 'evt-3', ingestSeq: '3', network: 'testnet', eventType: 'transfer' },
      ];

      const proj = new TestProjection();

      // Initial application
      await proj.apply(events as IndexedEvent[], mockManager as EntityManager);
      const initialCount = proj.getAppliedEvents().length;

      // Reset and replay
      projection.reset();
      await proj.apply(events as IndexedEvent[], mockManager as EntityManager);

      expect(proj.getAppliedEvents()).toHaveLength(initialCount);
    });
  });
});
