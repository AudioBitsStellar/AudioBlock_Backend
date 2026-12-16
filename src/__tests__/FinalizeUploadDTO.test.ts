import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FinalizeUploadDTO } from '../dtos/FinalizeUploadDTO';

const TOTAL_CHUNKS_TYPE_MESSAGE =
  'totalChunks must be a number conforming to the specified constraints';

const validPayload = {
  fileId: 'upload-1',
  totalChunks: 3,
  title: 'Midnight Drive',
  description: 'A synthwave single',
  genre: 'Electronic',
  coverArtPath: 'covers/midnight-drive.png',
};

const REQUIRED_STRINGS: [string, string][] = [
  ['fileId', 'File ID is required.'],
  ['title', 'Song title address is required.'],
  ['description', 'Song description is required.'],
  ['genre', 'Song genre is required.'],
  ['coverArtPath', 'Cover art path is required.'],
];

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(FinalizeUploadDTO, payload), { whitelist: true });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('FinalizeUploadDTO (#1172)', () => {
  it('accepts a payload with only the required fields', async () => {
    expect(await errorsFor(validPayload)).toEqual({});
  });

  it('accepts a payload with every optional field', async () => {
    expect(
      await errorsFor({
        ...validPayload,
        genreId: '3f2b8c1e-5d4a-4e6b-9a7c-1b2d3e4f5a6b',
        composers: 'Ada, Grace',
      }),
    ).toEqual({});
  });

  it('reports every required field when the payload is empty', async () => {
    expect(await errorsFor({})).toEqual({
      fileId: ['File ID is required.', 'fileId must be a string'],
      totalChunks: ['Total chunks is required.', TOTAL_CHUNKS_TYPE_MESSAGE],
      title: ['Song title address is required.', 'title must be a string'],
      description: ['Song description is required.', 'description must be a string'],
      genre: ['Song genre is required.', 'genre must be a string'],
      coverArtPath: ['Cover art path is required.', 'coverArtPath must be a string'],
    });
  });

  it.each(REQUIRED_STRINGS)('rejects an empty %s', async (field, message) => {
    expect(await errorsFor({ ...validPayload, [field]: '' })).toEqual({ [field]: [message] });
  });

  it.each([...REQUIRED_STRINGS.map(([field]) => field), 'composers'])(
    'rejects a non-string %s',
    async (field) => {
      expect(await errorsFor({ ...validPayload, [field]: 42 })).toEqual({
        [field]: [`${field} must be a string`],
      });
    },
  );

  it.each(['3', NaN, Infinity, true])('rejects %p as totalChunks', async (totalChunks) => {
    expect(await errorsFor({ ...validPayload, totalChunks })).toEqual({
      totalChunks: [TOTAL_CHUNKS_TYPE_MESSAGE],
    });
  });

  it.each(['', 'electronic', '3f2b8c1e-5d4a-4e6b-9a7c', 42])(
    'rejects %p as genreId',
    async (genreId) => {
      expect(await errorsFor({ ...validPayload, genreId })).toEqual({
        genreId: ['genreId must be a UUID'],
      });
    },
  );

  it.each(['genreId', 'composers'])('treats a null %s as omitted', async (field) => {
    expect(await errorsFor({ ...validPayload, [field]: null })).toEqual({});
  });
});
