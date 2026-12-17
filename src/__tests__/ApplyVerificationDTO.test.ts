import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApplyVerificationDTO } from '../dtos/ApplyVerificationDTO';
import {
  VERIFICATION_LINK_MAX_LENGTH,
  VERIFICATION_MAX_LINKS,
} from '../entities/ArtistVerification';

const DISPLAY_NAME_LENGTH_MESSAGE = 'displayNameProof must be between 1 and 200 characters';

const validPayload = {
  displayNameProof: 'Ada Lovelace',
  socialLinks: ['https://twitter.com/ada'],
  musicLinks: ['https://open.spotify.com/artist/ada'],
};

const LINK_FIELDS: [string, string][] = [
  ['socialLinks', 'social'],
  ['musicLinks', 'music'],
];

const linkOfLength = (length: number) => 'https://example.com/'.padEnd(length, 'a');
const links = (count: number) =>
  Array.from({ length: count }, (_, i) => `https://example.com/${i}`);

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(ApplyVerificationDTO, payload), {
    whitelist: true,
  });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('ApplyVerificationDTO required fields (#1163)', () => {
  it('accepts a payload with only the required fields', async () => {
    expect(await errorsFor(validPayload)).toEqual({});
  });

  it('reports every required field when the payload is empty', async () => {
    const errors = await errorsFor({});
    expect(Object.keys(errors).sort()).toEqual(['displayNameProof', 'musicLinks', 'socialLinks']);
    expect(errors.displayNameProof).toEqual([
      'displayNameProof must be a string',
      DISPLAY_NAME_LENGTH_MESSAGE,
    ]);
    expect(errors.socialLinks).toContain('socialLinks must be an array');
    expect(errors.musicLinks).toContain('musicLinks must be an array');
  });

  it.each([1, 200])('accepts a displayNameProof of %i characters', async (length) => {
    expect(await errorsFor({ ...validPayload, displayNameProof: 'a'.repeat(length) })).toEqual({});
  });

  it.each([0, 201])('rejects a displayNameProof of %i characters', async (length) => {
    expect(await errorsFor({ ...validPayload, displayNameProof: 'a'.repeat(length) })).toEqual({
      displayNameProof: [DISPLAY_NAME_LENGTH_MESSAGE],
    });
  });

  it('rejects a non-string displayNameProof', async () => {
    const errors = await errorsFor({ ...validPayload, displayNameProof: 42 });
    expect(errors.displayNameProof).toContain('displayNameProof must be a string');
  });
});

describe('ApplyVerificationDTO notes (#1163)', () => {
  it.each([
    ['empty', ''],
    ['short', 'Please review'],
    ['maximum-length', 'a'.repeat(2000)],
    ['null', null],
  ])('accepts %s notes', async (_case, notes) => {
    expect(await errorsFor({ ...validPayload, notes })).toEqual({});
  });

  it('rejects notes over 2000 characters', async () => {
    expect(await errorsFor({ ...validPayload, notes: 'a'.repeat(2001) })).toEqual({
      notes: ['notes must be shorter than or equal to 2000 characters'],
    });
  });

  it('rejects non-string notes', async () => {
    const errors = await errorsFor({ ...validPayload, notes: 42 });
    expect(errors.notes).toContain('notes must be a string');
  });
});

describe.each(LINK_FIELDS)('ApplyVerificationDTO %s list bounds (#1163)', (field, label) => {
  it('accepts http links, the maximum count and the maximum length', async () => {
    const maxLinks = [
      'http://example.com',
      linkOfLength(VERIFICATION_LINK_MAX_LENGTH),
      ...links(VERIFICATION_MAX_LINKS - 2),
    ];
    expect(maxLinks).toHaveLength(VERIFICATION_MAX_LINKS);
    expect(await errorsFor({ ...validPayload, [field]: maxLinks })).toEqual({});
  });

  it('rejects an empty list', async () => {
    expect(await errorsFor({ ...validPayload, [field]: [] })).toEqual({
      [field]: [`at least one ${label} link is required`],
    });
  });

  it('rejects more than the maximum number of links', async () => {
    expect(
      await errorsFor({ ...validPayload, [field]: links(VERIFICATION_MAX_LINKS + 1) }),
    ).toEqual({
      [field]: [`${field} must contain no more than ${VERIFICATION_MAX_LINKS} elements`],
    });
  });

  it('rejects a link over the maximum length', async () => {
    expect(
      await errorsFor({
        ...validPayload,
        [field]: [linkOfLength(VERIFICATION_LINK_MAX_LENGTH + 1)],
      }),
    ).toEqual({
      [field]: [
        `each value in ${field} must be longer than or equal to 1 and shorter than or equal to ${VERIFICATION_LINK_MAX_LENGTH} characters`,
      ],
    });
  });
});

describe.each(LINK_FIELDS)('ApplyVerificationDTO %s values (#1163)', (field, label) => {
  const urlMessage = `each ${label} link must be a valid http(s) URL`;

  it.each(['not a url', 'ftp://example.com/a', 'javascript:alert(1)', 'http://localhost'])(
    'rejects %p even alongside a valid link',
    async (link) => {
      expect(await errorsFor({ ...validPayload, [field]: ['https://example.com', link] })).toEqual({
        [field]: [urlMessage],
      });
    },
  );

  it.each([null, 42])('rejects the non-string element %p', async (link) => {
    const errors = await errorsFor({ ...validPayload, [field]: [link] });
    expect(errors[field]).toContain(urlMessage);
  });

  it.each([null, 'https://example.com'])('rejects the non-array value %p', async (value) => {
    const errors = await errorsFor({ ...validPayload, [field]: value });
    expect(errors[field]).toContain(`${field} must be an array`);
  });
});
