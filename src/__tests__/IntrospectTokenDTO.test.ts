import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IntrospectTokenDTO } from '../dtos/IntrospectTokenDTO';

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(IntrospectTokenDTO, payload));
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('IntrospectTokenDTO (#1173)', () => {
  it('accepts a token on its own', async () => {
    expect(await errorsFor({ token: 'header.payload.signature' })).toEqual({});
  });

  it.each([
    ['access_token', 'access_token'],
    ['refresh_token', 'refresh_token'],
    ['an unrecognised hint, which RFC 7662 lets the server ignore', 'custom_token'],
    ['undefined', undefined],
    ['null', null],
  ])('accepts %s as token_type_hint', async (_label, token_type_hint) => {
    expect(await errorsFor({ token: 'header.payload.signature', token_type_hint })).toEqual({});
  });

  it.each<[string, Record<string, unknown>]>([
    ['missing', {}],
    ['null', { token: null }],
  ])('rejects a token that is %s', async (_label, payload) => {
    expect(await errorsFor(payload)).toEqual({
      token: ['Token is required', 'Token must be a string'],
    });
  });

  it('rejects an empty token', async () => {
    expect(await errorsFor({ token: '' })).toEqual({ token: ['Token is required'] });
  });

  it.each([[42], [true], [{ value: 'token' }], [['token']]])(
    'rejects %p as a token',
    async (token) => {
      expect(await errorsFor({ token })).toEqual({ token: ['Token must be a string'] });
    },
  );

  it.each([[42], [false], [{}], [['access_token']]])(
    'rejects %p as token_type_hint',
    async (token_type_hint) => {
      expect(await errorsFor({ token: 'header.payload.signature', token_type_hint })).toEqual({
        token_type_hint: ['token_type_hint must be a string'],
      });
    },
  );

  it('reports every invalid field at once', async () => {
    expect(await errorsFor({ token: '', token_type_hint: 42 })).toEqual({
      token: ['Token is required'],
      token_type_hint: ['token_type_hint must be a string'],
    });
  });
});
