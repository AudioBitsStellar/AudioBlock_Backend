import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCoverDTO } from '../dtos/CreateCoverDTO';

const validPayload = { fileId: 'cover-upload-123' };

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateCoverDTO, payload), {
    whitelist: true,
  });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('CreateCoverDTO (#1169)', () => {
  it('accepts a valid fileId', async () => {
    expect(await errorsFor(validPayload)).toEqual({});
  });

  it('rejects a missing fileId (all constraints fire)', async () => {
    expect(await errorsFor({})).toEqual({
      fileId: ['fileId must be a string', 'fileId should not be empty'],
    });
  });

  it('rejects an empty fileId', async () => {
    expect(await errorsFor({ ...validPayload, fileId: '' })).toEqual({
      fileId: ['fileId should not be empty'],
    });
  });

  it('rejects a non-string fileId', async () => {
    expect(await errorsFor({ ...validPayload, fileId: 42 })).toEqual({
      fileId: ['fileId must be a string'],
    });
  });
});
