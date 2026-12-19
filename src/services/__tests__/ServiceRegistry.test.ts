import { ServiceRegistry, SERVICE_NAMES, getService } from '../ServiceRegistry';

class Counter {
  static created = 0;
  readonly id: number;
  constructor() {
    Counter.created += 1;
    this.id = Counter.created;
  }
}

describe('ServiceRegistry', () => {
  beforeEach(() => {
    for (const name of ServiceRegistry.getRegisteredServices()) {
      ServiceRegistry.unregister(name);
    }
    Counter.created = 0;
  });

  describe('register / getService', () => {
    it('instantiates a class once and reuses it as a singleton by default', () => {
      ServiceRegistry.register('counter', Counter);

      const a = ServiceRegistry.getService<Counter>('counter');
      const b = ServiceRegistry.getService<Counter>('counter');

      expect(a).toBeInstanceOf(Counter);
      expect(a).toBe(b);
      expect(Counter.created).toBe(1);
    });

    it('calls an arrow-function factory directly', () => {
      const instance = { kind: 'factory' };
      const factory = jest.fn(() => instance);
      ServiceRegistry.register('factory', () => factory());

      expect(ServiceRegistry.getService('factory')).toBe(instance);
      expect(factory).toHaveBeenCalledTimes(1);
    });

    it('creates a fresh instance on every call when singleton is false', () => {
      ServiceRegistry.register('counter', Counter, { singleton: false });

      const a = ServiceRegistry.getService<Counter>('counter');
      const b = ServiceRegistry.getService<Counter>('counter');

      expect(a).not.toBe(b);
      expect(Counter.created).toBe(2);
    });

    it('is lazy: nothing is constructed until first lookup', () => {
      ServiceRegistry.register('counter', Counter);

      expect(Counter.created).toBe(0);
    });

    it('throws a descriptive error for an unknown service', () => {
      expect(() => ServiceRegistry.getService('missing')).toThrow(
        'Service "missing" not registered in ServiceRegistry',
      );
    });

    it('propagates a factory error and caches nothing', () => {
      const factory = jest
        .fn()
        .mockImplementationOnce(() => {
          throw new Error('boom');
        })
        .mockImplementation(() => ({ ok: true }));
      ServiceRegistry.register('flaky', () => factory());

      expect(() => ServiceRegistry.getService('flaky')).toThrow('boom');
      expect(ServiceRegistry.getService('flaky')).toEqual({ ok: true });
    });

    it('re-registering a name replaces the factory and drops the cached instance', () => {
      ServiceRegistry.register('svc', () => ({ v: 1 }));
      expect(ServiceRegistry.getService('svc')).toEqual({ v: 1 });

      ServiceRegistry.register('svc', () => ({ v: 2 }));

      expect(ServiceRegistry.getService('svc')).toEqual({ v: 2 });
    });

    it('re-runs a singleton factory that returned a falsy value', () => {
      const factory = jest.fn(() => 0);
      ServiceRegistry.register('zero', () => factory());

      ServiceRegistry.getService('zero');
      ServiceRegistry.getService('zero');

      expect(factory).toHaveBeenCalledTimes(2);
    });

    it('treats a non-arrow function as a constructor and calls it with new', () => {
      function legacyFactory(this: { made?: boolean }) {
        this.made = true;
      }
      ServiceRegistry.register('legacy', legacyFactory as unknown as () => unknown);

      expect(ServiceRegistry.getService('legacy')).toEqual({ made: true });
    });

    it('getService helper delegates to the registry', () => {
      ServiceRegistry.register(SERVICE_NAMES.CACHE_SERVICE, Counter);

      expect(getService<Counter>(SERVICE_NAMES.CACHE_SERVICE)).toBe(
        ServiceRegistry.getService(SERVICE_NAMES.CACHE_SERVICE),
      );
    });
  });

  describe('has', () => {
    it('reports registration, independent of instantiation', () => {
      expect(ServiceRegistry.has('counter')).toBe(false);

      ServiceRegistry.register('counter', Counter);

      expect(ServiceRegistry.has('counter')).toBe(true);
      expect(Counter.created).toBe(0);
    });

    it('is case-sensitive', () => {
      ServiceRegistry.register('Counter', Counter);

      expect(ServiceRegistry.has('counter')).toBe(false);
    });
  });

  describe('clear', () => {
    it('drops the cached singleton so the next lookup builds a new one', () => {
      ServiceRegistry.register('counter', Counter);
      const first = ServiceRegistry.getService<Counter>('counter');

      ServiceRegistry.clear('counter');
      const second = ServiceRegistry.getService<Counter>('counter');

      expect(second).not.toBe(first);
      expect(second.id).toBe(2);
      expect(ServiceRegistry.has('counter')).toBe(true);
    });

    it('leaves other services cached', () => {
      ServiceRegistry.register('a', Counter);
      ServiceRegistry.register('b', Counter);
      const b = ServiceRegistry.getService('b');
      ServiceRegistry.getService('a');

      ServiceRegistry.clear('a');

      expect(ServiceRegistry.getService('b')).toBe(b);
    });

    it('is a no-op for an unknown name', () => {
      expect(() => ServiceRegistry.clear('missing')).not.toThrow();
      expect(ServiceRegistry.has('missing')).toBe(false);
    });
  });

  describe('clearAll', () => {
    it('drops every cached instance but keeps the registrations', () => {
      ServiceRegistry.register('a', Counter);
      ServiceRegistry.register('b', Counter);
      const a = ServiceRegistry.getService('a');
      const b = ServiceRegistry.getService('b');

      ServiceRegistry.clearAll();

      expect(ServiceRegistry.getRegisteredServices()).toEqual(['a', 'b']);
      expect(ServiceRegistry.getService('a')).not.toBe(a);
      expect(ServiceRegistry.getService('b')).not.toBe(b);
    });

    it('is safe on an empty registry', () => {
      expect(() => ServiceRegistry.clearAll()).not.toThrow();
    });
  });

  describe('unregister', () => {
    it('removes the registration so lookups fail', () => {
      ServiceRegistry.register('counter', Counter);
      ServiceRegistry.getService('counter');

      ServiceRegistry.unregister('counter');

      expect(ServiceRegistry.has('counter')).toBe(false);
      expect(() => ServiceRegistry.getService('counter')).toThrow('not registered');
    });

    it('is a no-op for an unknown name', () => {
      ServiceRegistry.register('keep', Counter);

      expect(() => ServiceRegistry.unregister('missing')).not.toThrow();
      expect(ServiceRegistry.getRegisteredServices()).toEqual(['keep']);
    });
  });

  describe('getRegisteredServices', () => {
    it('returns names in registration order', () => {
      ServiceRegistry.register(SERVICE_NAMES.USER_SERVICE, Counter);
      ServiceRegistry.register(SERVICE_NAMES.SONG_SERVICE, Counter);

      expect(ServiceRegistry.getRegisteredServices()).toEqual(['UserService', 'SongService']);
    });

    it('returns a copy that cannot change the registry', () => {
      ServiceRegistry.register('a', Counter);
      const names = ServiceRegistry.getRegisteredServices();
      names.push('injected');

      expect(ServiceRegistry.getRegisteredServices()).toEqual(['a']);
      expect(ServiceRegistry.has('injected')).toBe(false);
    });

    it('is empty when nothing is registered', () => {
      expect(ServiceRegistry.getRegisteredServices()).toEqual([]);
    });
  });
});
