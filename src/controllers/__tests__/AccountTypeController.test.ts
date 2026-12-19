import { AccountTypeController } from '../AccountTypeController';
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

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const mockSetAccountType = jest.fn();
const mockGetAccountType = jest.fn();
const mockUpgradeToArtist = jest.fn();

jest.mock('../../services/AccountTypeService', () => ({
  AccountTypeService: jest.fn().mockImplementation(() => ({
    setAccountType: (...args: unknown[]) => mockSetAccountType(...args),
    getAccountType: (...args: unknown[]) => mockGetAccountType(...args),
    upgradeToArtist: (...args: unknown[]) => mockUpgradeToArtist(...args),
  })),
}));

describe('AccountTypeController', () => {
  let controller: AccountTypeController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new AccountTypeController();
  });

  describe('setAccountType', () => {
    it('returns 200 and updates account type for valid input', async () => {
      const updatedUser = {
        id: 'u1',
        role: UserRole.ARTIST,
        username: 'artist-user',
        artistName: 'Cool Artist',
        bio: 'Music lover',
      };
      mockSetAccountType.mockResolvedValue(updatedUser);

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { accountType: UserRole.ARTIST, artistName: 'Cool Artist', bio: 'Music lover' },
      });
      const res = createMockResponse();

      await controller.setAccountType(req, res as any);

      expect(mockSetAccountType).toHaveBeenCalledWith('u1', UserRole.ARTIST, {
        artistName: 'Cool Artist',
        bio: 'Music lover',
      });
      assertSuccessResponse(res, {
        status: 200,
        message: 'Account type updated successfully',
        data: { user: updatedUser },
      });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({
        body: { accountType: UserRole.ARTIST },
      });
      const res = createMockResponse();

      await controller.setAccountType(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'User authentication required' });
    });

    it('returns 400 for invalid validation data', async () => {
      const req = createMockRequest({
        user: { id: 'u1' },
        body: { accountType: 'INVALID_ROLE' },
      });
      const res = createMockResponse();

      await controller.setAccountType(req, res as any);

      assertErrorResponse(res, { status: 400 });
    });

    it('handles service errors during account type update', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockSetAccountType.mockRejectedValue(AppError.badRequest('User already has this account type'));

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { accountType: UserRole.ARTIST, artistName: 'Artist' },
      });
      const res = createMockResponse();

      await controller.setAccountType(req, res as any);

      assertErrorResponse(res, { status: 400, message: 'User already has this account type' });
    });
  });

  describe('getAccountType', () => {
    it('returns 200 with account type information', async () => {
      const accountInfo = {
        id: 'u1',
        role: UserRole.ARTIST,
        username: 'artist-user',
        email: 'artist@example.com',
        name: 'Cool Artist',
        isArtist: true,
        isListener: false,
        canUploadContent: true,
      };
      mockGetAccountType.mockResolvedValue(accountInfo);

      const req = createMockRequest({
        user: { id: 'u1' },
      });
      const res = createMockResponse();

      await controller.getAccountType(req, res as any);

      expect(mockGetAccountType).toHaveBeenCalledWith('u1');
      assertSuccessResponse(res, {
        status: 200,
        data: {
          accountType: UserRole.ARTIST,
          isArtist: true,
          isListener: false,
          canUploadContent: true,
          user: {
            id: 'u1',
            role: UserRole.ARTIST,
            username: 'artist-user',
            name: 'Cool Artist',
            email: 'artist@example.com',
          },
        },
      });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({});
      const res = createMockResponse();

      await controller.getAccountType(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'User authentication required' });
    });

    it('handles service errors during retrieval', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockGetAccountType.mockRejectedValue(AppError.notFound('User not found'));

      const req = createMockRequest({
        user: { id: 'missing-user' },
      });
      const res = createMockResponse();

      await controller.getAccountType(req, res as any);

      assertErrorResponse(res, { status: 404, message: 'User not found' });
    });

    it('distinguishes between artist and listener roles', async () => {
      const listenerInfo = {
        id: 'u2',
        role: UserRole.LISTENER,
        username: 'listener-user',
        email: 'listener@example.com',
        name: 'Music Fan',
        isArtist: false,
        isListener: true,
        canUploadContent: false,
      };
      mockGetAccountType.mockResolvedValue(listenerInfo);

      const req = createMockRequest({
        user: { id: 'u2' },
      });
      const res = createMockResponse();

      await controller.getAccountType(req, res as any);

      assertSuccessResponse(res, {
        status: 200,
        data: {
          accountType: UserRole.LISTENER,
          isArtist: false,
          isListener: true,
          canUploadContent: false,
        },
      });
    });
  });

  describe('upgradeToArtist', () => {
    it('returns 200 and upgrades listener to artist', async () => {
      const updatedUser = {
        id: 'u1',
        role: UserRole.ARTIST,
        username: 'new-artist',
        name: 'New Artist',
        bio: 'Starting my music journey',
      };
      mockUpgradeToArtist.mockResolvedValue(updatedUser);

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { artistName: 'New Artist', bio: 'Starting my music journey' },
      });
      const res = createMockResponse();

      await controller.upgradeToArtist(req, res as any);

      expect(mockUpgradeToArtist).toHaveBeenCalledWith('u1', {
        artistName: 'New Artist',
        bio: 'Starting my music journey',
      });
      assertSuccessResponse(res, {
        status: 200,
        message: 'Account upgraded to artist successfully',
        data: {
          user: {
            id: 'u1',
            role: UserRole.ARTIST,
            username: 'new-artist',
            name: 'New Artist',
            bio: 'Starting my music journey',
          },
        },
      });
    });

    it('returns 401 when user is not authenticated', async () => {
      const req = createMockRequest({
        body: { artistName: 'Artist', bio: 'Bio' },
      });
      const res = createMockResponse();

      await controller.upgradeToArtist(req, res as any);

      assertErrorResponse(res, { status: 401, message: 'User authentication required' });
    });

    it('handles errors when user is already an artist', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockUpgradeToArtist.mockRejectedValue(AppError.badRequest('User is already an artist'));

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { artistName: 'Artist', bio: 'Bio' },
      });
      const res = createMockResponse();

      await controller.upgradeToArtist(req, res as any);

      assertErrorResponse(res, { status: 400, message: 'User is already an artist' });
    });

    it('requires both artistName and bio for upgrade', async () => {
      const { AppError } = jest.requireActual('../../errors/AppError');
      mockUpgradeToArtist.mockRejectedValue(AppError.validation('Missing required fields'));

      const req = createMockRequest({
        user: { id: 'u1' },
        body: { artistName: 'Artist' },
      });
      const res = createMockResponse();

      await controller.upgradeToArtist(req, res as any);

      assertErrorResponse(res, { status: 400 });
    });
  });
});
