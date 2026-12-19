import {
  PrivyInvalidTokenError,
  PrivyUnknownKeyError,
  PrivyKeyUnavailableError,
  PrivyMalformedTokenError,
  PrivyUserNotSyncedError,
  PrivySessionRevokedError,
  isPrivyAvailabilityFailure,
} from '../privy/PrivyErrors';

describe('PrivyInvalidTokenError', () => {
  it('creates error with correct name and message', () => {
    const message = 'Token signature verification failed';
    const error = new PrivyInvalidTokenError(message);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('PrivyInvalidTokenError');
    expect(error.message).toBe(message);
  });

  it('is not an availability failure', () => {
    const error = new PrivyInvalidTokenError('Bad token');
    expect(isPrivyAvailabilityFailure(error)).toBe(false);
  });

  it('can be caught as Error', () => {
    const error = new PrivyInvalidTokenError('Test');
    expect(error instanceof Error).toBe(true);
  });
});

describe('PrivyUnknownKeyError', () => {
  it('creates error with correct name and message', () => {
    const message = 'Key ID not found in JWKS';
    const error = new PrivyUnknownKeyError(message);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('PrivyUnknownKeyError');
    expect(error.message).toBe(message);
  });

  it('is not an availability failure', () => {
    const error = new PrivyUnknownKeyError('Unknown kid');
    expect(isPrivyAvailabilityFailure(error)).toBe(false);
  });
});

describe('PrivyKeyUnavailableError', () => {
  it('creates error with message and no cause', () => {
    const message = 'JWKS endpoint unreachable';
    const error = new PrivyKeyUnavailableError(message);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('PrivyKeyUnavailableError');
    expect(error.message).toBe(message);
    expect(error.cause).toBeUndefined();
  });

  it('creates error with message and cause', () => {
    const originalError = new Error('Network timeout');
    const error = new PrivyKeyUnavailableError('Failed to fetch JWKS', originalError);

    expect(error.name).toBe('PrivyKeyUnavailableError');
    expect(error.message).toBe('Failed to fetch JWKS');
    expect(error.cause).toBe(originalError);
  });

  it('is an availability failure', () => {
    const error = new PrivyKeyUnavailableError('Service unavailable');
    expect(isPrivyAvailabilityFailure(error)).toBe(true);
  });

  it('preserves cause chain for debugging', () => {
    const networkError = new Error('Connection refused');
    const availabilityError = new PrivyKeyUnavailableError('Cannot reach Privy', networkError);

    expect(availabilityError.cause).toBe(networkError);
    expect((availabilityError.cause as Error).message).toBe('Connection refused');
  });
});

describe('PrivyMalformedTokenError', () => {
  it('creates error with correct name and message', () => {
    const message = 'Token is not a valid JWT';
    const error = new PrivyMalformedTokenError(message);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('PrivyMalformedTokenError');
    expect(error.message).toBe(message);
  });

  it('is not an availability failure', () => {
    const error = new PrivyMalformedTokenError('Missing kid header');
    expect(isPrivyAvailabilityFailure(error)).toBe(false);
  });

  it('distinguishes from other token errors', () => {
    const malformed = new PrivyMalformedTokenError('Malformed');
    const invalid = new PrivyInvalidTokenError('Invalid');

    expect(malformed.name).toBe('PrivyMalformedTokenError');
    expect(invalid.name).toBe('PrivyInvalidTokenError');
  });
});

describe('PrivyUserNotSyncedError', () => {
  it('creates error with privyUserId', () => {
    const privyUserId = 'privy-user-123';
    const error = new PrivyUserNotSyncedError(privyUserId);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('PrivyUserNotSyncedError');
    expect(error.privyUserId).toBe(privyUserId);
  });

  it('has standard error message', () => {
    const error = new PrivyUserNotSyncedError('privy-user-456');
    expect(error.message).toBe('No local account is linked to this Privy identity yet');
  });

  it('is not an availability failure', () => {
    const error = new PrivyUserNotSyncedError('privy-user-789');
    expect(isPrivyAvailabilityFailure(error)).toBe(false);
  });

  it('preserves privyUserId for account creation flow', () => {
    const privyUserId = 'privy-user-first-login';
    const error = new PrivyUserNotSyncedError(privyUserId);

    expect(error.privyUserId).toBe(privyUserId);
    // Error can be caught and privyUserId extracted for first-login sync
  });
});

describe('PrivySessionRevokedError', () => {
  it('creates error with sessionId', () => {
    const sessionId = 'session-123';
    const error = new PrivySessionRevokedError(sessionId);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('PrivySessionRevokedError');
    expect(error.sessionId).toBe(sessionId);
  });

  it('has standard error message', () => {
    const error = new PrivySessionRevokedError('session-456');
    expect(error.message).toBe('This session has been revoked');
  });

  it('is not an availability failure', () => {
    const error = new PrivySessionRevokedError('session-789');
    expect(isPrivyAvailabilityFailure(error)).toBe(false);
  });

  it('distinguishes from token expiration', () => {
    const revoked = new PrivySessionRevokedError('session-123');
    const invalid = new PrivyInvalidTokenError('Token expired');

    expect(revoked.name).toBe('PrivySessionRevokedError');
    expect(invalid.name).toBe('PrivyInvalidTokenError');
  });
});

describe('isPrivyAvailabilityFailure', () => {
  it('returns true for PrivyKeyUnavailableError', () => {
    expect(isPrivyAvailabilityFailure(new PrivyKeyUnavailableError('unavailable'))).toBe(true);
  });

  it('returns true when cause is a string', () => {
    expect(isPrivyAvailabilityFailure(new PrivyKeyUnavailableError('unavailable', 'cause'))).toBe(
      true,
    );
  });

  it('returns false for PrivyInvalidTokenError', () => {
    expect(isPrivyAvailabilityFailure(new PrivyInvalidTokenError('invalid'))).toBe(false);
  });

  it('returns false for PrivyUnknownKeyError', () => {
    expect(isPrivyAvailabilityFailure(new PrivyUnknownKeyError('unknown key'))).toBe(false);
  });

  it('returns false for PrivyMalformedTokenError', () => {
    expect(isPrivyAvailabilityFailure(new PrivyMalformedTokenError('malformed'))).toBe(false);
  });

  it('returns false for PrivyUserNotSyncedError', () => {
    expect(isPrivyAvailabilityFailure(new PrivyUserNotSyncedError('privy-user-id'))).toBe(false);
  });

  it('returns false for PrivySessionRevokedError', () => {
    expect(isPrivyAvailabilityFailure(new PrivySessionRevokedError('session-id'))).toBe(false);
  });

  it('returns false for plain Error', () => {
    expect(isPrivyAvailabilityFailure(new Error('generic error'))).toBe(false);
  });

  it('returns false for null', () => {
    expect(isPrivyAvailabilityFailure(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(isPrivyAvailabilityFailure(undefined)).toBe(false);
  });

  it('returns false for string', () => {
    expect(isPrivyAvailabilityFailure('error message')).toBe(false);
  });
});
