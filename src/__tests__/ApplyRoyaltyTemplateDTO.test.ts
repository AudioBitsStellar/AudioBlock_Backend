import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApplyRoyaltyTemplateDTO } from '../dtos/ApplyRoyaltyTemplateDTO';

const UUID_V4 = '3f2b8c1e-5d4a-4e6b-9a7c-1b2d3e4f5a6b';

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(ApplyRoyaltyTemplateDTO, payload), {
    whitelist: true,
  });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('ApplyRoyaltyTemplateDTO (#1162)', () => {
  it.each([UUID_V4, UUID_V4.toUpperCase()])('accepts the v4 UUID %s', async (templateId) => {
    expect(await errorsFor({ templateId })).toEqual({});
  });

  it('rejects a missing templateId', async () => {
    expect(await errorsFor({})).toEqual({
      templateId: ['templateId must be a valid template id.'],
    });
  });

  it.each([
    ['null', null],
    ['an empty string', ''],
    ['a number', 42],
    ['an array', [UUID_V4]],
    ['a non-UUID string', 'template-1'],
    ['a truncated UUID', UUID_V4.slice(0, -1)],
    ['an overlong UUID', `${UUID_V4}0`],
    ['a padded UUID', ` ${UUID_V4} `],
    ['a v1 UUID', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'],
    ['the nil UUID', '00000000-0000-0000-0000-000000000000'],
  ])('rejects %s as templateId', async (_case, templateId) => {
    expect(await errorsFor({ templateId })).toEqual({
      templateId: ['templateId must be a valid template id.'],
    });
  });
});
