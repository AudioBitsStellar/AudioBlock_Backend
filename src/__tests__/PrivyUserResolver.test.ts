import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { PrivyUserResolver } from '../services/privy/PrivyUserResolver';
import { User, UserRole } from '../entities/User';
import { PrivyUserNotSyncedError } from '../services/privy/PrivyErrors';
import { AppError } from '../errors/AppError';

jest.mock('../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

import AppDataSource from '../config/db';

beforeEach(() => {
  jest.clearAllMocks();
});

describe('PrivyUserResolver.resolve', () => {
  let resolver: PrivyUserResolver;
  let mockUserRepo: any;

  beforeEach(() => {
    mockUserRepo = {
      findOneBy: jest.fn(),
    };
    (AppDataSource.getRepository as jest.Mock).mockReturnValue(mockUserRepo);
    resolver = new PrivyUserResolver(AppDataSource as DataSource);
  });

  it('resolves a valid user and returns all profile fields', async () => {
    const mockUser = {
      id: 'user-1',
      role: UserRole.ARTIST,
      email: 'john@example.com',
      username: 'johndoe',
      name: 'John Doe',
      walletAddress: '0x1234567890abcdef',
      stellarPublicKey: 'GCABXZ2FCIG7IJIG...ABC',
      emailVerified: true,
      profileImage: 'https://example.com/avatar.jpg',
      privyUserId: 'did:privy:abc123',
      deletedAt: null,
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    const result = await resolver.resolve('did:privy:abc123');

    expect(mockUserRepo.findOneBy).toHaveBeenCalledWith({ privyUserId: 'did:privy:abc123' });
    expect(result).toEqual({
      id: 'user-1',
      role: UserRole.ARTIST,
      email: 'john@example.com',
      username: 'johndoe',
      name: 'John Doe',
      walletAddress: '0x1234567890abcdef',
      stellarPublicKey: 'GCABXZ2FCIG7IJIG...ABC',
      emailVerified: true,
      profileImage: 'https://example.com/avatar.jpg',
    });
  });

  it('throws PrivyUserNotSyncedError when user does not exist', async () => {
    mockUserRepo.findOneBy.mockResolvedValue(null);

    await expect(resolver.resolve('did:privy:nonexistent')).rejects.toThrow(PrivyUserNotSyncedError);
  });

  it('throws PrivyUserNotSyncedError when user is deleted (tombstoned)', async () => {
    const mockUser = {
      id: 'user-1',
      role: UserRole.ARTIST,
      email: 'deleted@example.com',
      privyUserId: 'did:privy:abc123',
      deletedAt: new Date('2026-12-01'),
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    await expect(resolver.resolve('did:privy:abc123')).rejects.toThrow(PrivyUserNotSyncedError);
  });

  it('throws AppError.authorization when user has pending deletion', async () => {
    const mockUser = {
      id: 'user-1',
      role: UserRole.ARTIST,
      email: 'pending-deletion@example.com',
      privyUserId: 'did:privy:abc123',
      deletedAt: null,
      deletionRequestedAt: new Date('2026-12-18'),
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    await expect(resolver.resolve('did:privy:abc123')).rejects.toThrow(
      AppError.authorization('Account deletion is pending for this account'),
    );
  });

  it('handles users with optional fields (email, username, name, etc.)', async () => {
    const mockUser = {
      id: 'user-2',
      role: UserRole.LISTENER,
      email: undefined,
      username: undefined,
      name: undefined,
      walletAddress: undefined,
      stellarPublicKey: undefined,
      emailVerified: false,
      profileImage: undefined,
      privyUserId: 'did:privy:xyz789',
      deletedAt: null,
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    const result = await resolver.resolve('did:privy:xyz789');

    expect(result).toEqual({
      id: 'user-2',
      role: UserRole.LISTENER,
      email: undefined,
      username: undefined,
      name: undefined,
      walletAddress: undefined,
      stellarPublicKey: undefined,
      emailVerified: false,
      profileImage: undefined,
    });
  });

  it('uses the provided DataSource instance', async () => {
    const customDataSource = {
      getRepository: jest.fn().mockReturnValue(mockUserRepo),
    } as unknown as DataSource;

    const customResolver = new PrivyUserResolver(customDataSource);

    const mockUser = {
      id: 'user-1',
      role: UserRole.ARTIST,
      email: 'john@example.com',
      privyUserId: 'did:privy:custom',
      deletedAt: null,
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    await customResolver.resolve('did:privy:custom');

    expect(customDataSource.getRepository).toHaveBeenCalledWith(User);
  });

  it('throws PrivyUserNotSyncedError for valid Privy DIDs with no local account (first-login sync)', async () => {
    mockUserRepo.findOneBy.mockResolvedValue(null);

    const error: any = await resolver.resolve('did:privy:new-user').catch((e) => e);

    expect(error).toBeInstanceOf(PrivyUserNotSyncedError);
  });

  it('distinguishes between deleted (deletedAt set) and pending deletion (deletionRequestedAt set)', async () => {
    const deletedUserMock = {
      id: 'user-deleted',
      privyUserId: 'did:privy:deleted',
      deletedAt: new Date('2026-11-01'),
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(deletedUserMock);

    await expect(resolver.resolve('did:privy:deleted')).rejects.toThrow(PrivyUserNotSyncedError);

    mockUserRepo.findOneBy.mockReset();

    const pendingUserMock = {
      id: 'user-pending',
      privyUserId: 'did:privy:pending',
      deletedAt: null,
      deletionRequestedAt: new Date('2026-12-18'),
    };

    mockUserRepo.findOneBy.mockResolvedValue(pendingUserMock);

    await expect(resolver.resolve('did:privy:pending')).rejects.toThrow();
  });

  it('re-reads user from database on every request (not cached)', async () => {
    const mockUser = {
      id: 'user-1',
      role: UserRole.ARTIST,
      privyUserId: 'did:privy:abc123',
      deletedAt: null,
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    await resolver.resolve('did:privy:abc123');
    await resolver.resolve('did:privy:abc123');

    expect(mockUserRepo.findOneBy).toHaveBeenCalledTimes(2);
  });

  it('allows access to users with verified email', async () => {
    const mockUser = {
      id: 'user-1',
      role: UserRole.ARTIST,
      email: 'verified@example.com',
      emailVerified: true,
      privyUserId: 'did:privy:abc123',
      deletedAt: null,
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    const result = await resolver.resolve('did:privy:abc123');

    expect(result.emailVerified).toBe(true);
  });

  it('allows access to users with unverified email', async () => {
    const mockUser = {
      id: 'user-1',
      role: UserRole.LISTENER,
      email: 'unverified@example.com',
      emailVerified: false,
      privyUserId: 'did:privy:abc123',
      deletedAt: null,
      deletionRequestedAt: null,
    };

    mockUserRepo.findOneBy.mockResolvedValue(mockUser);

    const result = await resolver.resolve('did:privy:abc123');

    expect(result.emailVerified).toBe(false);
  });
});
