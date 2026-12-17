import crypto from 'crypto';
import {
  API_KEY_PREFIX,
  generateApiKey,
  hashApiKey,
  isApiKeyFormat,
  timingSafeEqualHex,
} from '../apiKeyCrypto';
import type { GeneratedApiKey } from '../apiKeyCrypto';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('API_KEY_PREFIX', () => {
  it('identifies AudioBlocks keys with the case-sensitive prefix abk', () => {
    expect(API_KEY_PREFIX).toBe('abk');
  });
});

describe('generateApiKey', () => {
  it('uses 32 random bytes for the key, SHA-256 hash and eight-character preview', () => {
    const secret = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
    const randomBytes = jest.spyOn(crypto, 'randomBytes');
    randomBytes.mockImplementation(() => Buffer.from(secret, 'hex'));

    const generated: GeneratedApiKey = generateApiKey();
    const expectedRawKey = `abk_${secret}`;

    expect(randomBytes).toHaveBeenCalledTimes(1);
    expect(randomBytes).toHaveBeenCalledWith(32);
    expect(generated).toEqual({
      rawKey: expectedRawKey,
      keyHash: crypto.createHash('sha256').update(expectedRawKey, 'utf8').digest('hex'),
      keyPrefix: 'abk_00010203',
    });
    expect(generated.rawKey).toMatch(/^abk_[0-9a-f]{64}$/);
    expect(isApiKeyFormat(generated.rawKey)).toBe(true);
    expect(generated.keyPrefix).toHaveLength(12);
    expect(generated.keyPrefix).not.toContain(secret);
  });

  it('generates distinct keys and hashes from successive controlled random values', () => {
    const randomBytes = jest.spyOn(crypto, 'randomBytes');
    randomBytes
      .mockImplementationOnce(() => Buffer.alloc(32, 0xab))
      .mockImplementationOnce(() => Buffer.alloc(32, 0xcd));

    const first = generateApiKey();
    const second = generateApiKey();

    expect(randomBytes).toHaveBeenCalledTimes(2);
    expect(first.rawKey).toBe(`abk_${'ab'.repeat(32)}`);
    expect(second.rawKey).toBe(`abk_${'cd'.repeat(32)}`);
    expect(first.keyHash).not.toBe(second.keyHash);
    expect(first.keyPrefix).toBe('abk_abababab');
    expect(second.keyPrefix).toBe('abk_cdcdcdcd');
  });

  it('propagates a random source failure', () => {
    const failure = new Error('random source unavailable');
    jest.spyOn(crypto, 'randomBytes').mockImplementation(() => {
      throw failure;
    });

    expect(() => generateApiKey()).toThrow(failure);
  });
});

describe('hashApiKey', () => {
  // Fixed SHA-256 vectors, calculated independently with Node.js crypto.
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['ABC', 'b5d4045c3f466fa91fe2cc6abe79232a1a57cdf104f7a26e716e0a1e2789df78'],
    ['hello', '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'],
    ['世界🌍', '5966978cf637acaf9c700486b5104d225cf00f73bf82f373975545388511f1c0'],
  ])('hashes %j consistently as lowercase SHA-256 hex', (input, expected) => {
    expect(hashApiKey(input)).toBe(expected);
    expect(hashApiKey(input)).toBe(expected);
    expect(hashApiKey(input)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('isApiKeyFormat', () => {
  const secret = '0123456789abcdef'.repeat(4);
  const validKey = `abk_${secret}`;

  it.each([validKey, `abk_${'0'.repeat(64)}`, `abk_${'f'.repeat(64)}`])(
    'accepts a complete lowercase key: %s',
    (value) => {
      expect(isApiKeyFormat(value)).toBe(true);
    },
  );

  it.each([
    ['wrong prefix', `other_${secret}`],
    ['uppercase prefix', `ABK_${secret}`],
    ['empty string', ''],
    ['missing underscore', `abk${secret}`],
    ['missing secret', 'abk_'],
    ['prefix only', 'abk'],
    ['short secret', `abk_${secret.slice(1)}`],
    ['long secret', `${validKey}0`],
    ['non-hex character', `abk_g${secret.slice(1)}`],
    ['uppercase hex', `abk_${secret.toUpperCase()}`],
    ['leading whitespace', ` ${validKey}`],
    ['trailing whitespace', `${validKey} `],
    ['embedded whitespace', `abk_ ${secret.slice(1)}`],
    ['leading newline', `\n${validKey}`],
    ['trailing newline', `${validKey}\n`],
    ['trailing CRLF', `${validKey}\r\n`],
    ['embedded newline', `abk_\n${secret.slice(1)}`],
    ['embedded null byte', `abk_\0${secret.slice(1)}`],
    ['embedded tab', `abk_\t${secret.slice(1)}`],
  ])('rejects %s', (_label, value) => {
    expect(isApiKeyFormat(value)).toBe(false);
  });
});

describe('isApiKeyFormat runtime guard', () => {
  it.each<unknown>([
    null,
    undefined,
    0,
    123,
    true,
    false,
    [],
    [`abk_${'a'.repeat(64)}`],
    {},
    new String(`abk_${'a'.repeat(64)}`),
  ])('rejects non-string runtime input %p', (value) => {
    // Deliberately cross the typed boundary to exercise the runtime guard.
    expect(isApiKeyFormat(value as string)).toBe(false);
  });
});

describe('timingSafeEqualHex', () => {
  const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const otherDigest = 'b5d4045c3f466fa91fe2cc6abe79232a1a57cdf104f7a26e716e0a1e2789df78';

  it.each([
    ['equal SHA-256 digests', digest, digest, true],
    ['different SHA-256 digests', digest, otherDigest, false],
    ['different decoded lengths', digest, digest.slice(2), false],
    ['reversed different lengths', digest.slice(2), digest, false],
    ['both empty', '', '', false],
    ['empty left', '', digest, false],
    ['empty right', digest, '', false],
    ['equivalent uppercase hex', digest, digest.toUpperCase(), true],
    ['equal leading zero bytes', `00${digest.slice(2)}`, `00${digest.slice(2)}`, true],
    ['leading zero byte retained', `00${digest}`, digest, false],
    ['all zero bytes', '00'.repeat(32), '00'.repeat(32), true],
    ['different first byte', `00${digest.slice(2)}`, digest, false],
    ['different last byte', `${digest.slice(0, -2)}00`, digest, false],
  ])('compares %s', (_label, left, right, expected) => {
    expect(timingSafeEqualHex(left, right)).toBe(expected);
  });
});

describe('timingSafeEqualHex malformed input', () => {
  // Characterize Buffer.from(hex) truncation; this helper does not validate hex syntax.
  it.each([
    ['entirely non-hex input', 'zz', 'zz', false],
    ['single unmatched nibble', 'a', 'a', false],
    ['invalid leading character', 'zab', 'ab', false],
    ['invalid trailing characters', 'abzz', 'ab', true],
    ['odd trailing nibble', 'abc', 'ab', true],
    ['embedded whitespace', 'ab cd', 'ab', true],
    ['embedded null byte', 'ab\0cd', 'ab', true],
    ['truncated but unequal bytes', 'abzz', 'ac', false],
  ])('preserves existing decoding behavior for %s', (_label, left, right, expected) => {
    expect(timingSafeEqualHex(left, right)).toBe(expected);
  });
});

describe('timingSafeEqualHex primitive', () => {
  const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const otherDigest = 'b5d4045c3f466fa91fe2cc6abe79232a1a57cdf104f7a26e716e0a1e2789df78';

  it('delegates equal-length nonempty buffers to crypto.timingSafeEqual', () => {
    const compare = jest.spyOn(crypto, 'timingSafeEqual');

    expect(timingSafeEqualHex(digest, otherDigest)).toBe(false);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare).toHaveBeenCalledWith(
      Buffer.from(digest, 'hex'),
      Buffer.from(otherDigest, 'hex'),
    );
  });

  it('rejects empty or unequal-length buffers before calling crypto.timingSafeEqual', () => {
    const compare = jest.spyOn(crypto, 'timingSafeEqual');

    expect(timingSafeEqualHex('', '')).toBe(false);
    expect(timingSafeEqualHex('zz', 'zz')).toBe(false);
    expect(timingSafeEqualHex('ab', 'abcd')).toBe(false);
    expect(compare).not.toHaveBeenCalled();
  });
});
