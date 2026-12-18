import crypto from 'crypto';
import {
  API_KEY_PREFIX,
  GeneratedApiKey,
  generateApiKey,
  hashApiKey,
  isApiKeyFormat,
  timingSafeEqualHex,
} from '../apiKeyCrypto';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('API key generation', () => {
  it('exports the expected key prefix', () => {
    expect(API_KEY_PREFIX).toBe('abk');
  });

  it('returns a raw key, its hash, and a display prefix', () => {
    jest.spyOn(crypto, 'randomBytes').mockReturnValue(Buffer.alloc(32, 0xab));

    const generated: GeneratedApiKey = generateApiKey();
    const rawKey = `abk_${'ab'.repeat(32)}`;

    expect(generated).toEqual({
      rawKey,
      keyHash: hashApiKey(rawKey),
      keyPrefix: 'abk_abababab',
    });
  });
});

describe('hashApiKey', () => {
  it('returns the SHA-256 digest of the supplied key', () => {
    expect(hashApiKey('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hashApiKey('abk_test')).toHaveLength(64);
  });

  it('throws when given a non-string value', () => {
    expect(() => hashApiKey(null as unknown as string)).toThrow(TypeError);
  });
});

describe('isApiKeyFormat', () => {
  it('accepts a key with exactly 64 lowercase hexadecimal secret characters', () => {
    expect(isApiKeyFormat(`abk_${'0'.repeat(64)}`)).toBe(true);
  });

  it.each([
    '',
    `abk_${'0'.repeat(63)}`,
    `abk_${'0'.repeat(65)}`,
    `abk_${'g'.repeat(64)}`,
    `abk_${'A'.repeat(64)}`,
    null,
  ])('rejects malformed candidate %p', (candidate) => {
    expect(isApiKeyFormat(candidate as string)).toBe(false);
  });
});

describe('timingSafeEqualHex', () => {
  it('compares valid equal-length hex values', () => {
    expect(timingSafeEqualHex('a1b2', 'a1b2')).toBe(true);
    expect(timingSafeEqualHex('a1b2', 'a1b3')).toBe(false);
    expect(timingSafeEqualHex('a1b2', 'a1')).toBe(false);
  });

  it.each([
    ['', ''],
    ['abzz', 'abyy'],
    ['a', 'a'],
    [null, 'ab'],
  ])('rejects malformed hex values %p and %p', (a, b) => {
    expect(timingSafeEqualHex(a as string, b as string)).toBe(false);
  });
});
