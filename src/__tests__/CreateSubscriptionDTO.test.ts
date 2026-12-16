import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateSubscriptionDTO } from '../dtos/CreateSubscriptionDTO';
import { SubscriptionTier } from '../entities/Subscription';

const TIER_MESSAGE = 'Tier must be one of: free, artist_pro, label';
const END_DATE_MESSAGE = 'endDate must be a valid ISO 8601 date string';

/** Mirrors the plainToInstance + validate flow used at runtime and returns messages by property. */
async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateSubscriptionDTO, payload), {
    whitelist: true,
  });
  return Object.fromEntries(
    errors.map((error) => [error.property, Object.values(error.constraints ?? {}).sort()]),
  );
}

describe('CreateSubscriptionDTO (#1170)', () => {
  it.each(Object.values(SubscriptionTier))(
    'accepts the %s tier without an endDate',
    async (tier) => {
      expect(await errorsFor({ tier })).toEqual({});
    },
  );

  it.each([
    ['a date-only string', '2027-01-31'],
    ['a UTC timestamp', '2027-01-31T10:00:00.000Z'],
    ['a timestamp with an offset', '2027-01-31T10:00:00+01:00'],
    ['undefined', undefined],
    ['null', null],
  ])('accepts %s as endDate', async (_label, endDate) => {
    expect(await errorsFor({ tier: SubscriptionTier.LABEL, endDate })).toEqual({});
  });

  it.each<[string, Record<string, unknown>]>([
    ['missing', {}],
    ['null', { tier: null }],
    ['empty', { tier: '' }],
    ['unknown', { tier: 'platinum' }],
    ['wrongly cased', { tier: 'FREE' }],
    ['a number', { tier: 1 }],
    ['an array holding a valid tier', { tier: ['free'] }],
  ])('rejects a tier that is %s', async (_label, payload) => {
    expect(await errorsFor(payload)).toEqual({ tier: [TIER_MESSAGE] });
  });

  it.each<[string, unknown]>([
    ['free text', 'next month'],
    ['an empty string', ''],
    ['a non-ISO date', '31/01/2027'],
    ['an out-of-range month', '2027-13-01'],
    ['an epoch number', 1801389600000],
  ])('rejects %s as endDate', async (_label, endDate) => {
    expect(await errorsFor({ tier: SubscriptionTier.FREE, endDate })).toEqual({
      endDate: [END_DATE_MESSAGE],
    });
  });

  it('reports every invalid field at once', async () => {
    expect(await errorsFor({ tier: 'platinum', endDate: 'soon' })).toEqual({
      tier: [TIER_MESSAGE],
      endDate: [END_DATE_MESSAGE],
    });
  });
});
