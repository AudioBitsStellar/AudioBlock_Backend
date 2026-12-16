import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserDTO } from '../dtos/CreateUserDTO';
import { UserRole } from '../entities/User';

const ROLE_MESSAGE = `role must be one of the following values: ${Object.values(UserRole).join(', ')}`;

const validPayload = {
  dynamixUserId: 'dyn-user-1',
  role: UserRole.ARTIST,
  walletAddress: 'wallet-address-1',
  email: 'artist@example.com',
  signature: 'signed-message',
  message: 'Sign in to AudioBlocks',
};

/** Validates without type coercion, so the declared constraints see the raw values. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateUserDTO, payload));
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('CreateUserDTO (#1171)', () => {
  it('accepts a payload with only the required fields', async () => {
    expect(await errorsFor(validPayload)).toEqual({});
  });

  it('accepts a payload with every optional field', async () => {
    expect(
      await errorsFor({
        ...validPayload,
        profileImage: 'https://cdn.example.com/avatar.png',
        username: 'artist',
        name: 'Test Artist',
        rewardPoints: 10,
      }),
    ).toEqual({});
  });

  it.each(Object.values(UserRole))('accepts the %s role', async (role) => {
    expect(await errorsFor({ ...validPayload, role })).toEqual({});
  });

  it('reports every required field when the payload is empty', async () => {
    expect(await errorsFor({})).toEqual({
      dynamixUserId: ['Artist name is required.', 'dynamixUserId must be a string'],
      role: ['Role is required.', ROLE_MESSAGE],
      walletAddress: ['Wallet address is required.', 'walletAddress must be a string'],
      email: ['email must be an email'],
      signature: ['signature must be a string'],
      message: ['message must be a string'],
    });
  });

  it.each([
    ['dynamixUserId', 'Artist name is required.'],
    ['walletAddress', 'Wallet address is required.'],
  ])('rejects an empty %s', async (field, message) => {
    expect(await errorsFor({ ...validPayload, [field]: '' })).toEqual({ [field]: [message] });
  });

  it.each([
    'dynamixUserId',
    'walletAddress',
    'signature',
    'message',
    'profileImage',
    'username',
    'name',
  ])('rejects a non-string %s', async (field) => {
    expect(await errorsFor({ ...validPayload, [field]: 42 })).toEqual({
      [field]: [`${field} must be a string`],
    });
  });

  it.each(['owner', 'ARTIST', 1])('rejects %p as a role', async (role) => {
    expect(await errorsFor({ ...validPayload, role })).toEqual({ role: [ROLE_MESSAGE] });
  });

  it.each(['', 'artist', 'artist@', '@example.com', 'a b@example.com', 42])(
    'rejects %p as an email',
    async (email) => {
      expect(await errorsFor({ ...validPayload, email })).toEqual({
        email: ['email must be an email'],
      });
    },
  );

  it.each(['10', NaN, Infinity])('rejects %p as rewardPoints', async (rewardPoints) => {
    expect(await errorsFor({ ...validPayload, rewardPoints })).toEqual({
      rewardPoints: ['rewardPoints must be a number conforming to the specified constraints'],
    });
  });

  it.each(['profileImage', 'username', 'name', 'rewardPoints'])(
    'treats a null %s as omitted',
    async (field) => {
      expect(await errorsFor({ ...validPayload, [field]: null })).toEqual({});
    },
  );

  it('validates coerced values under the implicit conversion AuthController uses', async () => {
    const dto = plainToInstance(
      CreateUserDTO,
      { ...validPayload, username: 42, rewardPoints: '10' },
      { enableImplicitConversion: true },
    );

    expect(await validate(dto)).toEqual([]);
    expect(dto).toMatchObject({ username: '42', rewardPoints: 10 });
  });
});
