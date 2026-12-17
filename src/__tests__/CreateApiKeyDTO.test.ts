import 'reflect-metadata';
import { validate } from 'class-validator';
import { CreateApiKeyDTO } from '../dtos/CreateApiKeyDTO';
import { ApiKeyScope } from '../entities/ApiKey';

function validatePayload(payload: Record<string, unknown>) {
  return validate(Object.assign(new CreateApiKeyDTO(), payload));
}

async function expectConstraints(
  payload: Record<string, unknown>,
  property: string,
  constraints: string[],
) {
  const errors = await validatePayload(payload);
  expect(errors).toHaveLength(1);
  const error = errors.find((entry) => entry.property === property);
  expect(error).toBeDefined();
  expect(Object.keys(error!.constraints ?? {}).sort()).toEqual([...constraints].sort());
  for (const message of Object.values(error!.constraints ?? {})) {
    expect(message).toEqual(expect.any(String));
    expect(message.length).toBeGreaterThan(0);
  }
}

describe('CreateApiKeyDTO name', () => {
  it.each([
    ['a valid string', 'Integration key'],
    ['whitespace only (no trimming constraint)', '   '],
    ['a long string (no length constraint)', 'a'.repeat(10000)],
  ])('accepts %s', async (_label, name) => {
    expect(await validatePayload({ name })).toEqual([]);
  });

  it('rejects an omitted name', async () => {
    await expectConstraints({}, 'name', ['isString', 'isNotEmpty']);
  });

  it.each<[string, unknown, string[]]>([
    ['an empty string', '', ['isNotEmpty']],
    ['undefined', undefined, ['isString', 'isNotEmpty']],
    ['null', null, ['isString', 'isNotEmpty']],
    ['a number', 42, ['isString']],
    ['a boolean', false, ['isString']],
    ['an array', [], ['isString']],
    ['an object', {}, ['isString']],
  ])('rejects %s', async (_label, name, constraints) => {
    await expectConstraints({ name }, 'name', constraints);
  });
});

describe('CreateApiKeyDTO scopes', () => {
  it.each<[string, Record<string, unknown>]>([
    ['omitted', {}],
    ['undefined', { scopes: undefined }],
    ['null', { scopes: null }],
    ['an empty array', { scopes: [] }],
    ['read-only', { scopes: [ApiKeyScope.READ_ONLY] }],
    ['upload', { scopes: [ApiKeyScope.UPLOAD] }],
    ['admin', { scopes: [ApiKeyScope.ADMIN] }],
    ['multiple scopes', { scopes: [ApiKeyScope.READ_ONLY, ApiKeyScope.UPLOAD, ApiKeyScope.ADMIN] }],
  ])('accepts %s', async (_label, payload) => {
    expect(await validatePayload({ name: 'Integration key', ...payload })).toEqual([]);
  });

  it.each<[string, unknown, string[]]>([
    ['an unknown scope', ['unknown'], ['isEnum']],
    ['incorrect casing', ['READ-ONLY'], ['isEnum']],
    ['a numeric entry', [42], ['isEnum']],
    ['a null entry', [null], ['isEnum']],
    ['a scalar enum value', ApiKeyScope.READ_ONLY, ['isArray']],
    ['an object', {}, ['isArray', 'isEnum']],
    ['mixed valid and invalid entries', [ApiKeyScope.UPLOAD, 'unknown'], ['isEnum']],
  ])('rejects %s', async (_label, scopes, constraints) => {
    await expectConstraints({ name: 'Integration key', scopes }, 'scopes', constraints);
  });
});

describe('CreateApiKeyDTO permissions', () => {
  it.each<[string, Record<string, unknown>]>([
    ['omitted', {}],
    ['undefined', { permissions: undefined }],
    ['null', { permissions: null }],
    ['an empty array', { permissions: [] }],
    ['one string', { permissions: ['songs:read'] }],
    ['several strings without a whitelist', { permissions: ['songs:read', 'custom:permission'] }],
    ['an empty string entry (no nonempty constraint)', { permissions: [''] }],
  ])('accepts %s', async (_label, payload) => {
    expect(await validatePayload({ name: 'Integration key', ...payload })).toEqual([]);
  });

  it.each<[string, unknown, string[]]>([
    ['a scalar string', 'songs:read', ['isArray']],
    ['a number', 42, ['isArray', 'isString']],
    ['an object', {}, ['isArray', 'isString']],
    ['numeric entries', [1, 2], ['isString']],
    ['object entries', [{}], ['isString']],
    ['a null entry', [null], ['isString']],
    ['mixed string and non-string entries', ['songs:read', false], ['isString']],
  ])('rejects %s', async (_label, permissions, constraints) => {
    await expectConstraints({ name: 'Integration key', permissions }, 'permissions', constraints);
  });
});

describe('CreateApiKeyDTO complete payloads', () => {
  it.each<[string, Record<string, unknown>]>([
    ['name only', { name: 'Integration key' }],
    ['one scope', { name: 'Reader', scopes: [ApiKeyScope.READ_ONLY] }],
    ['multiple scopes', { name: 'Uploader', scopes: [ApiKeyScope.READ_ONLY, ApiKeyScope.UPLOAD] }],
    ['permissions', { name: 'Custom', permissions: ['songs:read'] }],
    [
      'scopes and permissions',
      { name: 'Admin', scopes: [ApiKeyScope.ADMIN], permissions: ['songs:read', 'songs:write'] },
    ],
    ['empty optional arrays', { name: 'Empty', scopes: [], permissions: [] }],
  ])('accepts %s', async (_label, payload) => {
    expect(await validatePayload(payload)).toEqual([]);
  });

  it('reports all invalid fields without depending on error order', async () => {
    const errors = await validatePayload({ name: '', scopes: ['unknown'], permissions: [42] });
    expect(errors).toHaveLength(3);
    expect(errors.map((error) => error.property).sort()).toEqual(['name', 'permissions', 'scopes']);
    for (const [property, constraint] of [
      ['name', 'isNotEmpty'],
      ['scopes', 'isEnum'],
      ['permissions', 'isString'],
    ]) {
      expect(errors.find((error) => error.property === property)?.constraints).toEqual({
        [constraint]: expect.any(String),
      });
    }
  });
});
