import {
  createScreeningProviderFromEnv,
  DenylistScreeningProvider,
} from '../Compliance/sanctionsProviders';

describe('DenylistScreeningProvider.screen', () => {
  it('returns a denylist match for a configured key', async () => {
    const provider = new DenylistScreeningProvider([' GDENIED ', 'GOTHER']);

    await expect(provider.screen({ stellarPublicKey: 'GDENIED' })).resolves.toEqual({
      status: 'match',
      reference: 'denylist',
    });
  });

  it('returns clear for a key not on the denylist', async () => {
    const provider = new DenylistScreeningProvider(['', '   ', 'GDENIED']);

    await expect(provider.screen({ stellarPublicKey: 'GCLEAN' })).resolves.toEqual({
      status: 'clear',
    });
  });

  it('rejects unsupported provider configuration', () => {
    expect(() =>
      createScreeningProviderFromEnv({
        SANCTIONS_SCREENING_PROVIDER: 'unknown',
      } as NodeJS.ProcessEnv),
    ).toThrow('Unsupported SANCTIONS_SCREENING_PROVIDER: unknown');
  });
});
