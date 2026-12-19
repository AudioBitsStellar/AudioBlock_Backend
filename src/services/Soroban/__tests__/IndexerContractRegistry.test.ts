const mockContractIds: Record<string, string | undefined> = {};
const mockContractReads: string[] = [];

jest.mock('../../../config/soroban', () => {
  const read = (name: string) => {
    mockContractReads.push(name);
    const id = mockContractIds[name];
    if (!id) throw new Error(`SOROBAN_TESTNET_${name.toUpperCase()}_CONTRACT_ID is not configured`);
    return id;
  };
  return {
    SorobanContracts: {
      get nft() {
        return read('nft');
      },
      get artist() {
        return read('artist');
      },
      get catalog() {
        return read('catalog');
      },
      get royalty() {
        return read('royalty');
      },
      get marketplace() {
        return read('marketplace');
      },
    },
  };
});

import { buildIndexerContracts, IndexerContract } from '../IndexerContractRegistry';
import { ALL_CONTRACT_TYPES, ContractType, EVENT_DECODERS } from '../eventDecoders';

const CONFIGURED: Record<ContractType, string> = {
  nft: 'CNFT',
  artist: 'CARTIST',
  catalog: 'CCATALOG',
  royalty: 'CROYALTY',
  marketplace: 'CMARKET',
};

describe('buildIndexerContracts', () => {
  beforeEach(() => {
    mockContractReads.length = 0;
    for (const key of Object.keys(mockContractIds)) delete mockContractIds[key];
    Object.assign(mockContractIds, CONFIGURED);
  });

  it('returns one entry per contract type, in registry order, with configured ids', () => {
    const contracts = buildIndexerContracts();

    expect(contracts.map((c) => c.contractType)).toEqual(ALL_CONTRACT_TYPES);
    expect(contracts.map((c) => c.contractId)).toEqual(
      ALL_CONTRACT_TYPES.map((type) => CONFIGURED[type]),
    );
  });

  it('pairs each contract with its own event decoder', () => {
    for (const contract of buildIndexerContracts()) {
      expect(contract.decoder).toBe(EVENT_DECODERS[contract.contractType]);
      expect(typeof contract.decoder.decode).toBe('function');
    }
  });

  it('returns objects with exactly the IndexerContract fields', () => {
    const [first] = buildIndexerContracts();
    const expected: IndexerContract = {
      contractType: 'nft',
      contractId: 'CNFT',
      decoder: EVENT_DECODERS.nft,
    };

    expect(first).toEqual(expected);
    expect(Object.keys(first).sort()).toEqual(['contractId', 'contractType', 'decoder']);
  });

  it('applies a per-type override and leaves the other types on config', () => {
    const contracts = buildIndexerContracts({ royalty: 'COVERRIDE' });
    const byType = Object.fromEntries(contracts.map((c) => [c.contractType, c.contractId]));

    expect(byType).toEqual({ ...CONFIGURED, royalty: 'COVERRIDE' });
  });

  it('does not read config for an overridden type', () => {
    buildIndexerContracts({ nft: 'COVERRIDE' });

    expect(mockContractReads).not.toContain('nft');
    expect(mockContractReads).toHaveLength(ALL_CONTRACT_TYPES.length - 1);
  });

  it('propagates the config error when a contract id is missing', () => {
    delete mockContractIds.catalog;

    expect(() => buildIndexerContracts()).toThrow(
      'SOROBAN_TESTNET_CATALOG_CONTRACT_ID is not configured',
    );
  });

  it('lets an override stand in for a missing contract id', () => {
    delete mockContractIds.catalog;

    const contracts = buildIndexerContracts({ catalog: 'CFROMCLI' });
    expect(contracts.find((c) => c.contractType === 'catalog')?.contractId).toBe('CFROMCLI');
  });

  it('keeps an empty-string override, since only undefined falls back to config', () => {
    const contracts = buildIndexerContracts({ marketplace: '' });

    expect(contracts.find((c) => c.contractType === 'marketplace')?.contractId).toBe('');
  });

  it('treats an explicit undefined override as no override', () => {
    const contracts = buildIndexerContracts({ artist: undefined });

    expect(contracts.find((c) => c.contractType === 'artist')?.contractId).toBe('CARTIST');
  });

  it('builds fresh objects on every call', () => {
    const a = buildIndexerContracts();
    const b = buildIndexerContracts();

    expect(a).not.toBe(b);
    expect(a[0]).not.toBe(b[0]);
    expect(a).toEqual(b);
  });
});
