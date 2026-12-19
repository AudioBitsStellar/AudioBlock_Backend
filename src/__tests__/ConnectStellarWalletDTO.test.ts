import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConnectStellarWalletDTO } from '../dtos/ConnectStellarWalletDTO';

const VALID_PUBLIC_KEY = 'G' + 'A'.repeat(55); // 56 chars, matches ^G[A-Z2-7]{55}$

const FORMAT_MESSAGE = 'stellarPublicKey must be a valid Stellar G... address.';

const validPayload = { stellarPublicKey: VALID_PUBLIC_KEY };

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(ConnectStellarWalletDTO, payload), {
    whitelist: true,
  });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('ConnectStellarWalletDTO (#1166)', () => {
  it('accepts a valid Stellar public key', async () => {
    expect(await errorsFor(validPayload)).toEqual({});
  });

  it('rejects a missing stellarPublicKey (all constraints fire)', async () => {
    expect(await errorsFor({})).toEqual({
      stellarPublicKey: [
        'stellarPublicKey is required.',
        'stellarPublicKey must be a string',
        FORMAT_MESSAGE,
      ],
    });
  });

  it('rejects an empty stellarPublicKey', async () => {
    expect(await errorsFor({ ...validPayload, stellarPublicKey: '' })).toEqual({
      stellarPublicKey: ['stellarPublicKey is required.', FORMAT_MESSAGE],
    });
  });

  it('rejects a non-string stellarPublicKey', async () => {
    expect(await errorsFor({ ...validPayload, stellarPublicKey: 42 })).toEqual({
      stellarPublicKey: ['stellarPublicKey must be a string', FORMAT_MESSAGE],
    });
  });

  it.each([
    ['too short', 'G' + 'A'.repeat(10)],
    ['too long', 'G' + 'A'.repeat(56)],
    ['wrong prefix', 'T' + 'A'.repeat(55)],
    ['invalid character', 'G' + 'A'.repeat(54) + '!'],
  ])('rejects a %s stellarPublicKey', async (_label, stellarPublicKey) => {
    expect(await errorsFor({ ...validPayload, stellarPublicKey })).toEqual({
      stellarPublicKey: [FORMAT_MESSAGE],
    });
  });
});
