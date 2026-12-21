import 'reflect-metadata';
import { Request, Response } from 'express';
import { AppError } from '../../errors/AppError';

const mockVerifyAccessToken = jest.fn();
const mockGetMfaStatus = jest.fn();
const mockRevokeAllSessions = jest.fn();
const mockRevokeUserSessions = jest.fn();

jest.mock('../../services/PrivyService', () => ({ privyService: {} }));
jest.mock('../../services/privy/PrivySessionService', () => ({
  privySessionService: { revokeUserSessions: mockRevokeUserSessions },
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn() },
}));
jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

import { PrivyMfaController } from '../PrivyMfaController';

function createRequest(authorization?: string): Request {
  return {
    headers: authorization ? { authorization } : {},
    method: 'GET',
    path: '/api/privy/mfa',
  } as unknown as Request;
}

function createResponse(): Response & { status: jest.Mock; json: jest.Mock } {
  const res = {
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as Response & { status: jest.Mock; json: jest.Mock };
}

describe('PrivyMfaController', () => {
  let controller: PrivyMfaController;

  beforeEach(() => {
    jest.clearAllMocks();
    mockVerifyAccessToken.mockReturnValue({ sub: 'user-1', sid: 'session-1' });
    mockGetMfaStatus.mockResolvedValue({ enabled: true, methods: ['totp'] });
    mockRevokeAllSessions.mockResolvedValue(undefined);
    mockRevokeUserSessions.mockResolvedValue(undefined);
    controller = new PrivyMfaController({
      verifyAccessToken: mockVerifyAccessToken,
      getMfaStatus: mockGetMfaStatus,
      revokeAllSessions: mockRevokeAllSessions,
    } as unknown as ConstructorParameters<typeof PrivyMfaController>[0]);
  });

  describe('status', () => {
    it('returns the MFA status for the verified bearer token', async () => {
      const req = createRequest('Bearer access-token');
      const res = createResponse();

      await controller.status(req, res);

      expect(mockVerifyAccessToken).toHaveBeenCalledWith('access-token');
      expect(mockGetMfaStatus).toHaveBeenCalledWith('user-1');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: 'MFA status retrieved',
        sessionId: 'session-1',
        enabled: true,
        methods: ['totp'],
      });
    });

    it('rejects a missing bearer token', async () => {
      const req = createRequest();
      const res = createResponse();

      await controller.status(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockVerifyAccessToken).not.toHaveBeenCalled();
      expect(mockGetMfaStatus).not.toHaveBeenCalled();
    });

    it('rejects an empty bearer token', async () => {
      const req = createRequest('Bearer ');
      const res = createResponse();

      await controller.status(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockVerifyAccessToken).not.toHaveBeenCalled();
      expect(mockGetMfaStatus).not.toHaveBeenCalled();
    });

    it('maps Privy service errors to their HTTP status', async () => {
      mockGetMfaStatus.mockRejectedValue(AppError.externalService('Privy unavailable'));
      const req = createRequest('Bearer access-token');
      const res = createResponse();

      await controller.status(req, res);

      expect(res.status).toHaveBeenCalledWith(502);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: 'Privy unavailable' }),
      );
    });
  });

  describe('revokeSessions', () => {
    it('revokes remote and local sessions before returning success', async () => {
      const req = createRequest('Bearer access-token');
      const res = createResponse();

      await controller.revokeSessions(req, res);

      expect(mockRevokeAllSessions).toHaveBeenCalledWith('user-1');
      expect(mockRevokeUserSessions).toHaveBeenCalledWith('user-1');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: 'All Privy sessions revoked',
        privyUserId: 'user-1',
      });
    });

    it('does not report success when remote revocation fails', async () => {
      mockRevokeAllSessions.mockRejectedValue(AppError.externalService('Privy unavailable'));
      const req = createRequest('Bearer access-token');
      const res = createResponse();

      await controller.revokeSessions(req, res);

      expect(mockRevokeUserSessions).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(502);
      expect(res.status).not.toHaveBeenCalledWith(200);
    });
  });
});
