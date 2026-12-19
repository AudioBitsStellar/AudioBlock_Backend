import { AdminModerationController } from '../AdminModerationController';
import {
  createMockRequest,
  createMockResponse,
  assertSuccessResponse,
  assertErrorResponse,
} from '../../../tests/helpers';
import { UserRole } from '../../entities/User';

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { incr: jest.fn(), expire: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() },
}));

const mockSuspend = jest.fn();
const mockReinstate = jest.fn();
const mockRemoveComment = jest.fn();
const mockListAuditLogs = jest.fn();

jest.mock('../../services/AccountSuspensionService', () => ({
  AccountSuspensionService: {
    suspend: (...args: unknown[]) => mockSuspend(...args),
    reinstate: (...args: unknown[]) => mockReinstate(...args),
  },
}));

jest.mock('../../services/AdminModerationService', () => ({
  AdminModerationService: {
    removeComment: (...args: unknown[]) => mockRemoveComment(...args),
  },
}));

jest.mock('../../services/AdminAuditService', () => ({
  AdminAuditService: {
    list: (...args: unknown[]) => mockListAuditLogs(...args),
  },
}));

describe('AdminModerationController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('suspendUser', () => {
    it('returns 200 and suspends the account', async () => {
      const suspensionState = { id: 'u1', suspended: true, suspensionType: 'BAN' };
      mockSuspend.mockResolvedValue(suspensionState);

      const req = createMockRequest({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        params: { id: 'u1' },
        body: { type: 'BAN', reason: 'Violation of terms' },
      });
      const res = createMockResponse();

      await AdminModerationController.suspendUser(req, res as any);

      expect(mockSuspend).toHaveBeenCalledWith(
        { id: 'admin-1', role: UserRole.ADMIN },
        'u1',
        { type: 'BAN', reason: 'Violation of terms' },
      );
      assertSuccessResponse(res, { status: 200, message: 'Account restricted', data: suspensionState });
    });

    it('returns 401 when admin is not authenticated', async () => {
      const req = createMockRequest({
        params: { id: 'u1' },
        body: { type: 'BAN', reason: 'Violation' },
      });
      const res = createMockResponse();

      await AdminModerationController.suspendUser(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Admin not authenticated' });
    });

    it('surfaces a not-found service error as 404', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockSuspend.mockRejectedValue(AppError.notFound('User not found'));

      const req = createMockRequest({
        user: { id: 'admin-1', role: UserRole.ADMIN },
        params: { id: 'missing' },
        body: { type: 'BAN', reason: 'Violation' },
      });
      const res = createMockResponse();

      await AdminModerationController.suspendUser(req, res as any);

      assertErrorResponse(res, { status: 404, message: 'User not found' });
    });
  });

  describe('reinstateUser', () => {
    it('returns 200 and reinstates the account', async () => {
      mockReinstate.mockResolvedValue(undefined);

      const req = createMockRequest({
        params: { id: 'u1' },
      });
      const res = createMockResponse();

      await AdminModerationController.reinstateUser(req, res as any);

      expect(mockReinstate).toHaveBeenCalledWith('u1');
      assertSuccessResponse(res, { status: 200, message: 'Account reinstated' });
    });

    it('surfaces a not-found service error as 404', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockReinstate.mockRejectedValue(AppError.notFound('Account not found'));

      const req = createMockRequest({
        params: { id: 'missing' },
      });
      const res = createMockResponse();

      await AdminModerationController.reinstateUser(req, res as any);

      assertErrorResponse(res, { status: 404, message: 'Account not found' });
    });

    it('handles reinstatement of never-suspended account', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockReinstate.mockRejectedValue(AppError.badRequest('Account is not suspended'));

      const req = createMockRequest({
        params: { id: 'active-user' },
      });
      const res = createMockResponse();

      await AdminModerationController.reinstateUser(req, res as any);

      assertErrorResponse(res, { status: 400, message: 'Account is not suspended' });
    });
  });

  describe('removeComment', () => {
    it('returns 200 and removes the comment', async () => {
      mockRemoveComment.mockResolvedValue(undefined);

      const req = createMockRequest({
        params: { id: 'c1' },
      });
      const res = createMockResponse();

      await AdminModerationController.removeComment(req, res as any);

      expect(mockRemoveComment).toHaveBeenCalledWith('c1');
      assertSuccessResponse(res, { status: 200, message: 'Comment removed' });
    });

    it('surfaces a not-found service error as 404', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockRemoveComment.mockRejectedValue(AppError.notFound('Comment not found'));

      const req = createMockRequest({
        params: { id: 'missing' },
      });
      const res = createMockResponse();

      await AdminModerationController.removeComment(req, res as any);

      assertErrorResponse(res, { status: 404, message: 'Comment not found' });
    });
  });

  describe('listAuditLogs', () => {
    it('returns 200 with paginated audit logs', async () => {
      const mockLogs = {
        data: [
          { id: '1', actorId: 'admin-1', action: 'SUSPEND_USER', createdAt: new Date() },
        ],
        total: 1,
        page: 1,
        limit: 50,
      };
      mockListAuditLogs.mockResolvedValue(mockLogs);

      const req = createMockRequest({
        query: { page: '1', limit: '50' },
      });
      const res = createMockResponse();

      await AdminModerationController.listAuditLogs(req, res as any);

      expect(mockListAuditLogs).toHaveBeenCalledWith({
        page: 1,
        limit: 50,
        actorId: undefined,
      });
      assertSuccessResponse(res, { status: 200, data: mockLogs });
    });

    it('filters logs by actorId when provided', async () => {
      const mockLogs = {
        data: [
          { id: '1', actorId: 'admin-1', action: 'SUSPEND_USER' },
        ],
        total: 1,
        page: 1,
        limit: 50,
      };
      mockListAuditLogs.mockResolvedValue(mockLogs);

      const req = createMockRequest({
        query: { page: '1', limit: '50', actorId: 'admin-1' },
      });
      const res = createMockResponse();

      await AdminModerationController.listAuditLogs(req, res as any);

      expect(mockListAuditLogs).toHaveBeenCalledWith({
        page: 1,
        limit: 50,
        actorId: 'admin-1',
      });
      assertSuccessResponse(res, { status: 200, data: mockLogs });
    });

    it('rejects invalid actorId UUID format', async () => {
      const req = createMockRequest({
        query: { actorId: 'not-a-uuid' },
      });
      const res = createMockResponse();

      await AdminModerationController.listAuditLogs(req, res as any);

      assertErrorResponse(res, { status: 400 });
    });

    it('handles database errors', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockListAuditLogs.mockRejectedValue(AppError.internal('Database error'));

      const req = createMockRequest({
        query: { page: '1', limit: '50' },
      });
      const res = createMockResponse();

      await AdminModerationController.listAuditLogs(req, res as any);

      assertErrorResponse(res, { status: 500 });
    });
  });
});
