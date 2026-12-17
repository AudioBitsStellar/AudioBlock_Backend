import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateApiKeyDTO } from '../dtos/CreateApiKeyDTO';
import { ApiKeyScope } from '../entities/ApiKey';

const SCOPES_MESSAGE =
  'each value in scopes must be one of the following values: read-only, upload, admin';

const validPayload = { name: 'My API key' };

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateApiKeyDTO, payload), {
    whitelist: true,
  });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('CreateApiKeyDTO (#1167)', () => {
  it('accepts a payload with only the required name', async () => {
    expect(await errorsFor(validPayload)).toEqual({});
  });

  it('accepts a payload with valid optional scopes and permissions', async () => {
    expect(
      await errorsFor({
        ...validPayload,
        scopes: [ApiKeyScope.READ_ONLY, ApiKeyScope.UPLOAD],
        permissions: ['songs.read', 'songs.write'],
      }),
    ).toEqual({});
  });

  it.each(Object.values(ApiKeyScope))('accepts the %s scope', async (scope) => {
    expect(await errorsFor({ ...validPayload, scopes: [scope] })).toEqual({});
  });

  it('rejects a missing name (all constraints fire)', async () => {
    expect(await errorsFor({})).toEqual({
      name: ['name must be a string', 'name should not be empty'],
    });
  });

  it('rejects an empty name', async () => {
    expect(await errorsFor({ ...validPayload, name: '' })).toEqual({
      name: ['name should not be empty'],
    });
  });

  it('rejects a non-string name', async () => {
    expect(await errorsFor({ ...validPayload, name: 42 })).toEqual({
      name: ['name must be a string'],
    });
  });

  it.each([
    ['an unknown scope', { scopes: ['platinum'] }],
    ['wrongly cased scope', { scopes: ['READ_ONLY'] }],
    ['a number scope', { scopes: [1] }],
  ])('rejects scopes that are %s', async (_label, payload) => {
    expect(await errorsFor({ ...validPayload, ...payload })).toEqual({
      scopes: [SCOPES_MESSAGE],
    });
  });

  it('rejects a non-array scopes', async () => {
    expect(await errorsFor({ ...validPayload, scopes: 'read-only' })).toEqual({
      scopes: ['scopes must be an array'],
    });
  });

  it.each([['a non-string permission', { permissions: [42] }]])(
    'rejects permissions that are %s',
    async (_label, payload) => {
      expect(await errorsFor({ ...validPayload, ...payload })).toEqual({
        permissions: ['each value in permissions must be a string'],
      });
    },
  );

  it('rejects a non-array permissions', async () => {
    expect(await errorsFor({ ...validPayload, permissions: 'songs.read' })).toEqual({
      permissions: ['permissions must be an array'],
    });
  });

  it('treats null optional fields as omitted', async () => {
    expect(await errorsFor({ ...validPayload, scopes: null, permissions: null })).toEqual({});
  });
});
