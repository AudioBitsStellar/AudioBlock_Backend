import { getAddress, isAddress, ZeroAddress } from 'ethers';
import { LiskSepoliaFacetAddress } from '../facets';

const entries = Object.entries(LiskSepoliaFacetAddress);

describe('LiskSepoliaFacetAddress (#1158)', () => {
  it('exposes exactly the expected contracts', () => {
    expect(Object.keys(LiskSepoliaFacetAddress).sort()).toEqual([
      'AlbumFacet',
      'ArtistFacet',
      'Diamond',
      'MarketPlaceFacet',
      'SongFacet',
    ]);
  });

  it.each(entries)('%s is a non-zero checksummed address', (_name, address) => {
    expect(getAddress(address)).toBe(address);
    expect(address).not.toBe(ZeroAddress);
  });

  it('does not reuse an address across contracts', () => {
    expect(new Set(entries.map(([, address]) => address)).size).toBe(entries.length);
  });

  it.each(['', 'songFacet', 'UnknownFacet'])('has no address for the unknown key %p', (key) => {
    expect((LiskSepoliaFacetAddress as Record<string, string>)[key]).toBeUndefined();
  });

  it.each(entries)('%s fails validation when truncated or mistyped', (_name, address) => {
    expect(isAddress(address.slice(0, -1))).toBe(false);
    expect(isAddress(address.replace(/.$/, 'z'))).toBe(false);
  });
});
