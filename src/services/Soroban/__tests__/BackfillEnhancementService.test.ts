jest.mock('../../../config/soroban', () => ({
  getSorobanServer: jest.fn(() => ({})),
}));
jest.mock('../../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { getSorobanServer } from '../../../config/soroban';
import logger from '../../../config/logger';
import { BackfillEnhancementService } from '../BackfillEnhancementService';

const CONTRACT = 'cabc123';
const ONE_HOUR_MS = 3_600_000;
const ENV_KEYS = [
  'TESTNET_DEPLOYMENT_LEDGER',
  'MAINNET_DEPLOYMENT_LEDGER',
  'STANDALONE_DEPLOYMENT_LEDGER',
  'FUTURENET_DEPLOYMENT_LEDGER',
  'CABC123_DEPLOYMENT_LEDGER',
];

type Internals = {
  queryDeploymentLedger(contractId: string, network: string): Promise<number>;
  getFallbackDeploymentLedger(network: string): number;
};
const internals = (svc: BackfillEnhancementService) => svc as unknown as Internals;

describe('BackfillEnhancementService', () => {
  const savedEnv: Record<string, string | undefined> = {};
  let svc: BackfillEnhancementService;
  let now: number;

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    now = 1_700_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    (getSorobanServer as jest.Mock).mockImplementation(() => ({}));
    svc = new BackfillEnhancementService();
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    jest.restoreAllMocks();
  });

  describe('discoverDeploymentLedger', () => {
    it('uses the network-wide env ledger and caches it', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = '512345';

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(512345);
      expect(svc.getCacheStats()).toEqual({ size: 1, entries: [`testnet:${CONTRACT}`] });
      expect(getSorobanServer).not.toHaveBeenCalled();
    });

    it('serves a fresh cache hit without re-reading the environment', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = '512345';
      await svc.discoverDeploymentLedger(CONTRACT, 'testnet');

      process.env.TESTNET_DEPLOYMENT_LEDGER = '999';
      now += ONE_HOUR_MS - 1;

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(512345);
    });

    it('re-discovers once the one-hour cache entry has expired', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = '512345';
      await svc.discoverDeploymentLedger(CONTRACT, 'testnet');

      process.env.TESTNET_DEPLOYMENT_LEDGER = '600000';
      now += ONE_HOUR_MS; // expiry is exclusive: Date.now() < expiry

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(600000);
    });

    it('keys the cache by network and contract', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = '10';
      process.env.MAINNET_DEPLOYMENT_LEDGER = '20';

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(10);
      await expect(svc.discoverDeploymentLedger(CONTRACT, 'mainnet')).resolves.toBe(20);
      expect(svc.getCacheStats().entries).toEqual([`testnet:${CONTRACT}`, `mainnet:${CONTRACT}`]);
    });

    it('falls back to the network default when discovery fails, without caching it', async () => {
      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(100000);

      expect(getSorobanServer).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to discover deployment ledger, using fallback',
        expect.any(Error),
      );
      expect(svc.getCacheStats().size).toBe(0);

      // Not cached, so a second call queries again.
      await svc.discoverDeploymentLedger(CONTRACT, 'testnet');
      expect(getSorobanServer).toHaveBeenCalledTimes(2);
    });

    it('falls back when building the RPC client itself throws', async () => {
      (getSorobanServer as jest.Mock).mockImplementation(() => {
        throw new Error('SOROBAN_RPC_URL is not configured');
      });

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'mainnet')).resolves.toBe(1);
    });
  });

  describe('queryDeploymentLedger', () => {
    it('prefers the network-wide ledger over the contract-specific one', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = '111';
      process.env.CABC123_DEPLOYMENT_LEDGER = '222';

      await expect(internals(svc).queryDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(111);
    });

    it('uses the upper-cased contract-specific ledger when no network value is set', async () => {
      process.env.CABC123_DEPLOYMENT_LEDGER = '222';

      await expect(internals(svc).queryDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(222);
    });

    it('skips a non-numeric network value and uses the contract value', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = 'not-a-number';
      process.env.CABC123_DEPLOYMENT_LEDGER = '333';

      await expect(internals(svc).queryDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(333);
    });

    it('accepts ledger 0 from the environment', async () => {
      process.env.STANDALONE_DEPLOYMENT_LEDGER = '0';

      await expect(internals(svc).queryDeploymentLedger(CONTRACT, 'standalone')).resolves.toBe(0);
    });

    it('rejects when nothing is configured, since RPC lookup is not implemented', async () => {
      await expect(internals(svc).queryDeploymentLedger(CONTRACT, 'testnet')).rejects.toThrow(
        'Contract info query not yet implemented',
      );
      expect(getSorobanServer).toHaveBeenCalledTimes(1);
    });

    it('rejects when both values are non-numeric', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = 'abc';
      process.env.CABC123_DEPLOYMENT_LEDGER = '';

      await expect(internals(svc).queryDeploymentLedger(CONTRACT, 'testnet')).rejects.toThrow();
    });
  });

  describe('getFallbackDeploymentLedger', () => {
    it.each([
      ['testnet', 100000],
      ['mainnet', 1],
      ['standalone', 1],
      ['futurenet', 1],
      ['', 1],
    ])('returns the default for %p', (network, expected) => {
      expect(internals(svc).getFallbackDeploymentLedger(network)).toBe(expected);
    });
  });

  describe('setKnownDeployment', () => {
    it('pre-populates the cache so discovery skips env and RPC', async () => {
      process.env.TESTNET_DEPLOYMENT_LEDGER = '999';
      svc.setKnownDeployment(CONTRACT, 'testnet', 42);

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(42);
      expect(getSorobanServer).not.toHaveBeenCalled();
    });

    it('overwrites an earlier entry for the same key', async () => {
      svc.setKnownDeployment(CONTRACT, 'testnet', 42);
      svc.setKnownDeployment(CONTRACT, 'testnet', 43);

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(43);
      expect(svc.getCacheStats().size).toBe(1);
    });

    it('expires after one hour like a discovered entry', async () => {
      svc.setKnownDeployment(CONTRACT, 'testnet', 42);
      now += ONE_HOUR_MS;

      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(100000);
    });
  });

  describe('clearDiscoveryCache', () => {
    it('empties the cache and forces re-discovery', async () => {
      svc.setKnownDeployment(CONTRACT, 'testnet', 42);
      svc.setKnownDeployment('cother', 'mainnet', 7);

      svc.clearDiscoveryCache();

      expect(svc.getCacheStats()).toEqual({ size: 0, entries: [] });
      await expect(svc.discoverDeploymentLedger(CONTRACT, 'testnet')).resolves.toBe(100000);
    });

    it('is safe on an empty cache', () => {
      expect(() => svc.clearDiscoveryCache()).not.toThrow();
      expect(svc.getCacheStats().size).toBe(0);
    });
  });

  describe('getCacheStats', () => {
    it('starts empty', () => {
      expect(svc.getCacheStats()).toEqual({ size: 0, entries: [] });
    });

    it('still lists expired entries until they are re-discovered or cleared', () => {
      svc.setKnownDeployment(CONTRACT, 'testnet', 42);
      now += 2 * ONE_HOUR_MS;

      expect(svc.getCacheStats()).toEqual({ size: 1, entries: [`testnet:${CONTRACT}`] });
    });

    it('returns a copy of the keys, not the live map', () => {
      svc.setKnownDeployment(CONTRACT, 'testnet', 42);
      const stats = svc.getCacheStats();
      stats.entries.push('tampered');

      expect(svc.getCacheStats().entries).toEqual([`testnet:${CONTRACT}`]);
    });
  });
});
