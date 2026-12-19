import { AccountController } from '../AccountController';
import {
  createMockRequest,
  createMockResponse,
  assertSuccessResponse,
  assertErrorResponse,
} from '../../../tests/helpers';

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { incr: jest.fn(), expire: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() },
}));

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: {
    getRepository: jest.fn(() => ({
      findOne: jest.fn(),
      save: jest.fn(),
    })),
  },
}));

const mockExportUserData = jest.fn();
const mockRequestDeletion = jest.fn();
const mockCancelDeletion = jest.fn();
const mockGetStatus = jest.fn();
const mockDetectDuplicates = jest.fn();
const mockMergeAccounts = jest.fn();

jest.mock('../../services/AccountDeletionService', () => ({
  AccountDeletionService: jest.fn().mockImplementation(() => ({
    exportUserData: (...args: unknown[]) => mockExportUserData(...args),
    requestDeletion: (...args: unknown[]) => mockRequestDeletion(...args),
    cancelDeletion: (...args: unknown[]) => mockCancelDeletion(...args),
    getStatus: (...args: unknown[]) => mockGetStatus(...args),
  })),
}));

jest.mock('../../services/AccountMergeService', () => ({
  AccountMergeService: jest.fn().mockImplementation(() => ({
    detectDuplicates: (...args: unknown[]) => mockDetectDuplicates(...args),
    mergeAccounts: (...args: unknown[]) => mockMergeAccounts(...args),
  })),
}));

describe('AccountController', () => {
  let controller: AccountController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new AccountController();
  });

  describe('exportData', () => {
    it('returns 200 with exported user data', async () => {
      const exportedData = {
        user: { id: 'u1', username: 'user1', email: 'user@example.com' },
        songs: [],
        playlists: [],
      };
      mockExportUserData.mockResolvedValue(exportedData);

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.exportData(req, res as any);

      expect(mockExportUserData).toHaveBeenCalledWith('u1');
      assertSuccessResponse(res, { status: 200, data: { data: exportedData } });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({});
      const res = createMockResponse();

      await controller.exportData(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });

    it('handles service errors', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockExportUserData.mockRejectedValue(AppError.internal('Export failed'));

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.exportData(req, res as any);

      assertErrorResponse(res, { status: 500 });
    });
  });

  describe('requestDeletion', () => {
    it('returns 202 and schedules account deletion', async () => {
      const result = {
        referenceId: 'ref-123',
        scheduledDate: new Date().toISOString(),
      };
      mockRequestDeletion.mockResolvedValue(result);

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { confirm: true, reason: 'No longer using' },
      });
      const res = createMockResponse();

      await controller.requestDeletion(req, res as any);

      expect(mockRequestDeletion).toHaveBeenCalledWith('u1', 'No longer using');
      assertSuccessResponse(res, { status: 202, data: result });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({
        body: { confirm: true },
      });
      const res = createMockResponse();

      await controller.requestDeletion(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });

    it('returns 400 when confirmation is false', async () => {
      const req = createMockRequest({
        user: { id: 'u1' },
        body: { confirm: false },
      });
      const res = createMockResponse();

      await controller.requestDeletion(req, res as any);

      assertErrorResponse(res, { status: 400 });
    });

    it('returns 400 when confirmation is not provided', async () => {
      const req = createMockRequest({
        user: { id: 'u1' },
        body: {},
      });
      const res = createMockResponse();

      await controller.requestDeletion(req, res as any);

      assertErrorResponse(res, { status: 400 });
    });
  });

  describe('cancelDeletion', () => {
    it('returns 200 and cancels deletion request', async () => {
      mockCancelDeletion.mockResolvedValue(undefined);

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.cancelDeletion(req, res as any);

      expect(mockCancelDeletion).toHaveBeenCalledWith('u1');
      assertSuccessResponse(res, { status: 200, message: 'Account deletion request cancelled' });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({});
      const res = createMockResponse();

      await controller.cancelDeletion(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });

    it('handles errors when no deletion request exists', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockCancelDeletion.mockRejectedValue(AppError.notFound('No deletion request found'));

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.cancelDeletion(req, res as any);

      assertErrorResponse(res, { status: 404, message: 'No deletion request found' });
    });
  });

  describe('getDeletionStatus', () => {
    it('returns 200 with deletion status', async () => {
      const status = {
        hasPendingDeletion: true,
        scheduledDate: new Date().toISOString(),
        daysUntilDeletion: 25,
      };
      mockGetStatus.mockResolvedValue(status);

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.getDeletionStatus(req, res as any);

      expect(mockGetStatus).toHaveBeenCalledWith('u1');
      assertSuccessResponse(res, { status: 200, data: status });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({});
      const res = createMockResponse();

      await controller.getDeletionStatus(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });
  });

  describe('getProfile', () => {
    it('returns 200 with user profile excluding sensitive fields', async () => {
      const AppDataSource = require('../../config/db').default;
      const mockFindOne = jest.fn().mockResolvedValue({
        id: 'u1',
        username: 'user1',
        email: 'user@example.com',
        passwordHash: 'hashed',
        twoFactorSecret: 'secret',
        twoFactorRecoveryCodeHashes: 'codes',
      });
      AppDataSource.getRepository().findOne = mockFindOne;

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.getProfile(req, res as any);

      assertSuccessResponse(res, {
        status: 200,
        data: {
          profile: {
            id: 'u1',
            username: 'user1',
            email: 'user@example.com',
          },
        },
      });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({});
      const res = createMockResponse();

      await controller.getProfile(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });

    it('returns 404 when user is not found', async () => {
      const AppDataSource = require('../../config/db').default;
      AppDataSource.getRepository().findOne = jest.fn().mockResolvedValue(null);

      const req = createMockRequest({
        user: { id: 'missing' },
      });
      const res = createMockResponse();

      await controller.getProfile(req, res as any);

      assertErrorResponse(res, { status: 404, message: 'User not found' });
    });
  });

  describe('updateProfile', () => {
    it('returns 200 and updates profile fields', async () => {
      const AppDataSource = require('../../config/db').default;
      const mockUser = {
        id: 'u1',
        username: 'old-name',
        name: 'Old Name',
        bio: 'Old bio',
        website: undefined,
        profileImage: undefined,
        pageCover: undefined,
        isProfilePublic: true,
        passwordHash: 'hashed',
        twoFactorSecret: 'secret',
        twoFactorRecoveryCodeHashes: 'codes',
      };
      const mockFindOne = jest.fn().mockResolvedValue(mockUser);
      const mockSave = jest.fn().mockResolvedValue(mockUser);
      AppDataSource.getRepository().findOne = mockFindOne;
      AppDataSource.getRepository().save = mockSave;

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { username: 'new-name', bio: 'New bio' },
      });
      const res = createMockResponse();

      await controller.updateProfile(req, res as any);

      expect(mockSave).toHaveBeenCalled();
      assertSuccessResponse(res, {
        status: 200,
        message: 'Profile updated successfully',
      });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({
        body: { username: 'new-name' },
      });
      const res = createMockResponse();

      await controller.updateProfile(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });

    it('returns 404 when user is not found', async () => {
      const AppDataSource = require('../../config/db').default;
      AppDataSource.getRepository().findOne = jest.fn().mockResolvedValue(null);

      const req = createMockRequest({
        user: { id: 'missing' },
        body: { username: 'new-name' },
      });
      const res = createMockResponse();

      await controller.updateProfile(req, res as any);

      assertErrorResponse(res, { status: 404, message: 'User not found' });
    });

    it('returns 409 when username is already taken', async () => {
      const AppDataSource = require('../../config/db').default;
      const mockUser = {
        id: 'u1',
        username: 'old-name',
        name: 'Old Name',
        passwordHash: 'hashed',
        twoFactorSecret: 'secret',
        twoFactorRecoveryCodeHashes: 'codes',
      };
      const mockFindOne = jest.fn()
        .mockResolvedValueOnce(mockUser)
        .mockResolvedValueOnce({ id: 'u2', username: 'taken' });
      AppDataSource.getRepository().findOne = mockFindOne;

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { username: 'taken' },
      });
      const res = createMockResponse();

      await controller.updateProfile(req, res as any);

      assertErrorResponse(res, { status: 409, message: 'Username already taken' });
    });
  });

  describe('detectDuplicates', () => {
    it('returns 200 with list of potential duplicate accounts', async () => {
      const duplicates = [
        { id: 'u2', email: 'same@example.com', walletAddress: null, privyUserId: null, username: 'dup1', createdAt: new Date() },
      ];
      mockDetectDuplicates.mockResolvedValue(duplicates);

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.detectDuplicates(req, res as any);

      expect(mockDetectDuplicates).toHaveBeenCalledWith('u1');
      assertSuccessResponse(res, { status: 200, data: { duplicates } });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({});
      const res = createMockResponse();

      await controller.detectDuplicates(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });

    it('returns 200 with empty list when no duplicates found', async () => {
      mockDetectDuplicates.mockResolvedValue([]);

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.detectDuplicates(req, res as any);

      assertSuccessResponse(res, { status: 200, data: { duplicates: [] } });
    });
  });

  describe('mergeAccounts', () => {
    it('returns 200 and merges accounts', async () => {
      const result = {
        primaryUserId: 'u1',
        secondaryUserId: 'u2',
        mergedAt: new Date().toISOString(),
        itemsMerged: 15,
      };
      mockMergeAccounts.mockResolvedValue(result);

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { secondaryUserId: 'u2' },
      });
      const res = createMockResponse();

      await controller.mergeAccounts(req, res as any);

      expect(mockMergeAccounts).toHaveBeenCalledWith('u1', 'u2', req);
      assertSuccessResponse(res, {
        status: 200,
        message: 'Accounts merged successfully',
        data: result,
      });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({
        body: { secondaryUserId: 'u2' },
      });
      const res = createMockResponse();

      await controller.mergeAccounts(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'Unauthorized' });
    });

    it('returns 400 when secondaryUserId is missing', async () => {
      const req = createMockRequest({
        user: { id: 'u1' },
        body: {},
      });
      const res = createMockResponse();

      await controller.mergeAccounts(req, res as any);

      assertErrorResponse(res, { status: 400, message: 'secondaryUserId is required' });
    });

    it('handles errors when accounts cannot be merged', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockMergeAccounts.mockRejectedValue(AppError.badRequest('Cannot merge with same account'));

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { secondaryUserId: 'u1' },
      });
      const res = createMockResponse();

      await controller.mergeAccounts(req, res as any);

      assertErrorResponse(res, { status: 400, message: 'Cannot merge with same account' });
    });
  });
});
