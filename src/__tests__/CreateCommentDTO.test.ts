import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCommentDTO } from '../dtos/CreateCommentDTO';
import { COMMENT_MAX_LENGTH } from '../entities/Comment';

const LENGTH_MESSAGE = `text must be between 1 and ${COMMENT_MAX_LENGTH} characters`;
const UUID_MESSAGE = 'parentId must be a valid UUID';

const validPayload = { text: 'Great song!' };

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateCommentDTO, payload), {
    whitelist: true,
  });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('CreateCommentDTO (#1168)', () => {
  it('accepts a valid comment', async () => {
    expect(await errorsFor(validPayload)).toEqual({});
  });

  it('accepts a valid comment with a parentId', async () => {
    expect(
      await errorsFor({
        ...validPayload,
        parentId: '550e8400-e29b-41d4-a716-446655440000',
      }),
    ).toEqual({});
  });

  it('accepts a comment of exactly 1 character', async () => {
    expect(await errorsFor({ ...validPayload, text: 'a' })).toEqual({});
  });

  it('accepts a comment of exactly the max length', async () => {
    expect(await errorsFor({ ...validPayload, text: 'a'.repeat(COMMENT_MAX_LENGTH) })).toEqual({});
  });

  it('rejects a missing text (all constraints fire)', async () => {
    expect(await errorsFor({})).toEqual({
      text: ['text must be a string', LENGTH_MESSAGE],
    });
  });

  it('rejects an empty text', async () => {
    expect(await errorsFor({ ...validPayload, text: '' })).toEqual({
      text: [LENGTH_MESSAGE],
    });
  });

  it('rejects a non-string text', async () => {
    expect(await errorsFor({ ...validPayload, text: 42 })).toEqual({
      text: ['text must be a string', LENGTH_MESSAGE],
    });
  });

  it('rejects text longer than the max length', async () => {
    expect(await errorsFor({ ...validPayload, text: 'a'.repeat(COMMENT_MAX_LENGTH + 1) })).toEqual({
      text: [LENGTH_MESSAGE],
    });
  });

  it('rejects an invalid parentId', async () => {
    expect(await errorsFor({ ...validPayload, parentId: 'not-a-uuid' })).toEqual({
      parentId: [UUID_MESSAGE],
    });
  });

  it('rejects a non-v4 parentId', async () => {
    expect(
      await errorsFor({ ...validPayload, parentId: '550e8400-e29b-11d4-a716-446655440000' }),
    ).toEqual({ parentId: [UUID_MESSAGE] });
  });

  it('treats null parentId as omitted', async () => {
    expect(await errorsFor({ ...validPayload, parentId: null })).toEqual({});
  });
});
