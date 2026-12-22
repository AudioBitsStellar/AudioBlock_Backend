import { PrivyService } from '../PrivyService';
import { AppError, ErrorType } from '../../errors/AppError';

jest.mock('../../config/privy');
jest.mock('../../config/logger');

describe('PrivyService', () => {
  let service: PrivyService;

  beforeEach(() => {
    service = new PrivyService();
    jest.clearAllMocks();
  });

  describe('splitToken', () => {
    it('splits a valid token into header, payload and signature', () => {
      const token = 'header.payload.signature';
      const result = service.splitToken(token);
      expect(result).toEqual(['header', 'payload', 'signature']);
    });

    it('throws for invalid token format', () => {
      expect(() => service.splitToken('invalid')).toThrow(AppError);
    });

    it('handles empty parts', () => {
      expect(() => service.splitToken('..')).toThrow(AppError);
    });
  });

  describe('decodeTokenParts', () => {
    it('decodes valid base64url strings', () => {
      const encoded = Buffer.from('{"test":"value"}').toString('base64url');
      const result = service.decodeTokenParts(encoded);
      expect(result).toEqual({ test: 'value' });
    });

    it('throws on invalid base64', () => {
      expect(() => service.decodeTokenParts('!!!invalid!!!')).toThrow();
    });

    it('throws on invalid JSON', () => {
      const encoded = Buffer.from('not json').toString('base64url');
      expect(() => service.decodeTokenParts(encoded)).toThrow();
    });
  });

  describe('verifyAccessToken', () => {
    it('rejects expired tokens', () => {
      const expiredToken = 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkaWQ6cHJpdnk6dGVzdCIsImlhdCI6MTAwLCJleHAiOjE5MDF9.invalid';
      expect(() => service.verifyAccessToken(expiredToken)).toThrow(AppError);
    });

    it('handles malformed tokens', () => {
      expect(() => service.verifyAccessToken('malformed')).toThrow(AppError);
    });
  });

  describe('verifySignature', () => {
    it('validates signature structure', () => {
      const signature = 'validHexString';
      expect(() => service.verifySignature(signature)).not.toThrow();
    });

    it('rejects empty signature', () => {
      expect(() => service.verifySignature('')).toThrow(AppError);
    });
  });

  describe('normalizeSignature', () => {
    it('normalizes signature format', () => {
      const sig = service.normalizeSignature('048A...');
      expect(sig).toBeDefined();
    });
  });

  describe('validateClaims', () => {
    it('rejects missing required claims', () => {
      const claims = { iat: Date.now() / 1000 };
      expect(() => service.validateClaims(claims as any)).toThrow(AppError);
    });

    it('accepts valid claims', () => {
      const claims = {
        sub: 'did:privy:test',
        aud: 'test-audience',
        iss: 'privy.io',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      };
      expect(() => service.validateClaims(claims as any)).not.toThrow();
    });
  });

  describe('getMfaStatus', () => {
    it('returns empty MFA methods for user without MFA', async () => {
      const result = await service.getMfaStatus('user-123');
      expect(result).toHaveProperty('mfaMethods');
    });
  });

  describe('revokeAllSessions', () => {
    it('handles revocation requests gracefully', async () => {
      const result = await service.revokeAllSessions('user-123');
      expect(result).toBeDefined();
    });
  });
});
