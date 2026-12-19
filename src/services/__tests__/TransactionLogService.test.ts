import { TransactionLogService } from '../TransactionLogService';

jest.mock('../../config/soroban', () => ({
  getSorobanNetwork: jest.fn(() => 'testnet'),
}));

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: {
    getRepository: jest.fn(() => ({
      create: jest.fn(),
      save: jest.fn(),
      findBy: jest.fn(),
      createQueryBuilder: jest.fn(),
    })),
  },
}));

describe('TransactionLogService', () => {
  let service: TransactionLogService;
  let mockRepo: any;

  beforeEach(() => {
    jest.clearAllMocks();
    const AppDataSource = require('../../config/db').default;
    mockRepo = AppDataSource.getRepository();
    service = new TransactionLogService();
  });

  describe('createLogEntry', () => {
    it('creates a log entry with transaction hash and network', async () => {
      const mockLog = {
        id: 'log-1',
        user_id: 'u1',
        txHash: 'hash123',
        chainNetwork: 'testnet',
        action: 'SONG_UPLOADED',
        description: 'User uploaded a new song',
        createdAt: new Date(),
      };

      mockRepo.create.mockReturnValue(mockLog);
      mockRepo.save.mockResolvedValue(mockLog);

      const result = await service.createLogEntry('u1', 'hash123', 'SONG_UPLOADED', 'User uploaded a new song');

      expect(mockRepo.create).toHaveBeenCalledWith({
        user_id: 'u1',
        txHash: 'hash123',
        chainNetwork: 'testnet',
        action: 'SONG_UPLOADED',
        description: 'User uploaded a new song',
      });
      expect(mockRepo.save).toHaveBeenCalledWith(mockLog);
      expect(result).toEqual(mockLog);
    });

    it('creates a log entry without network when txHash is empty', async () => {
      const mockLog = {
        id: 'log-2',
        user_id: 'u1',
        txHash: '',
        chainNetwork: null,
        action: 'USER_CREATED',
        description: 'New user registered',
        createdAt: new Date(),
      };

      mockRepo.create.mockReturnValue(mockLog);
      mockRepo.save.mockResolvedValue(mockLog);

      const result = await service.createLogEntry('u1', '', 'USER_CREATED', 'New user registered');

      expect(mockRepo.create).toHaveBeenCalledWith({
        user_id: 'u1',
        txHash: '',
        chainNetwork: null,
        action: 'USER_CREATED',
        description: 'New user registered',
      });
      expect(result).toEqual(mockLog);
    });

    it('handles database errors during save', async () => {
      mockRepo.create.mockReturnValue({});
      mockRepo.save.mockRejectedValue(new Error('Database connection failed'));

      await expect(
        service.createLogEntry('u1', 'hash', 'ACTION', 'Description'),
      ).rejects.toThrow('Database connection failed');
    });
  });

  describe('getLogsByUser', () => {
    it('returns all logs for a given user', async () => {
      const mockLogs = [
        { id: 'log-1', user_id: 'u1', action: 'SONG_UPLOADED', createdAt: new Date() },
        { id: 'log-2', user_id: 'u1', action: 'SONG_DELETED', createdAt: new Date() },
      ];
      mockRepo.findBy.mockResolvedValue(mockLogs);

      const result = await service.getLogsByUser('u1');

      expect(mockRepo.findBy).toHaveBeenCalledWith({ user_id: 'u1' });
      expect(result).toEqual(mockLogs);
    });

    it('returns empty array when user has no logs', async () => {
      mockRepo.findBy.mockResolvedValue([]);

      const result = await service.getLogsByUser('u-no-logs');

      expect(mockRepo.findBy).toHaveBeenCalledWith({ user_id: 'u-no-logs' });
      expect(result).toEqual([]);
    });

    it('handles database errors during retrieval', async () => {
      mockRepo.findBy.mockRejectedValue(new Error('Database error'));

      await expect(service.getLogsByUser('u1')).rejects.toThrow('Database error');
    });
  });

  describe('getAdminLogs', () => {
    it('returns paginated admin logs without filters', async () => {
      const mockLogs = [
        { id: 'log-1', user_id: 'u1', action: 'SONG_UPLOADED', txHash: 'hash1', description: 'Uploaded', createdAt: new Date() },
      ];
      const mockQueryBuilder = {
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([mockLogs, 1]),
      };
      mockRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      const result = await service.getAdminLogs({});

      expect(result.total).toBe(1);
      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toEqual({
        id: 'log-1',
        userId: 'u1',
        xdrHash: 'hash1',
        status: 'SONG_UPLOADED',
        errorMessage: 'Uploaded',
        createdAt: mockLogs[0].createdAt,
      });
    });

    it('filters logs by userId', async () => {
      const mockQueryBuilder = {
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      mockRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getAdminLogs({ userId: 'u1' });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.user_id = :userId',
        { userId: 'u1' },
      );
    });

    it('filters logs by status (action)', async () => {
      const mockQueryBuilder = {
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      mockRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getAdminLogs({ status: 'SONG_UPLOADED' });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.action = :status',
        { status: 'SONG_UPLOADED' },
      );
    });

    it('filters logs by date range', async () => {
      const mockQueryBuilder = {
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      mockRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getAdminLogs({
        startDate: '2026-12-01',
        endDate: '2026-12-19',
      });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.createdAt >= :startDate',
        { startDate: '2026-12-01' },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.createdAt <= :endDate',
        { endDate: '2026-12-19' },
      );
    });

    it('applies pagination with custom page and limit', async () => {
      const mockQueryBuilder = {
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      mockRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getAdminLogs({ page: 2, limit: 100 });

      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(100);
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(100);
    });

    it('defaults to page 1 and limit 50 when not provided', async () => {
      const mockQueryBuilder = {
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      mockRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getAdminLogs({});

      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(0);
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(50);
    });
  });

  describe('getWalletHistory', () => {
    it('returns paginated wallet history without filters', async () => {
      const mockLogs = [
        { id: 'tx-1', user_id: 'u1', action: 'ROYALTY_PAYOUT', amount: 100, description: 'Payout', createdAt: new Date(), txHash: 'hash1', relatedEntityId: null, relatedEntityType: null },
      ];
      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([mockLogs, 1]),
      };
      const mockBalanceQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ balance: '100' }),
      };

      mockRepo.createQueryBuilder
        .mockReturnValueOnce(mockQueryBuilder)
        .mockReturnValueOnce(mockBalanceQueryBuilder);

      const result = await service.getWalletHistory('u1');

      expect(result.total).toBe(1);
      expect(result.entries).toHaveLength(1);
      expect(result.page).toBe(1);
      expect(result.limit).toBe(20);
      expect(result.totalPages).toBe(1);
      expect(result.runningBalance).toBe(100);
    });

    it('applies type filter', async () => {
      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      const mockBalanceQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ balance: '0' }),
      };

      mockRepo.createQueryBuilder
        .mockReturnValueOnce(mockQueryBuilder)
        .mockReturnValueOnce(mockBalanceQueryBuilder);

      await service.getWalletHistory('u1', { type: 'ROYALTY_PAYOUT' });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('log.action = :type', { type: 'ROYALTY_PAYOUT' });
    });

    it('applies date range filters', async () => {
      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      const mockBalanceQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ balance: '0' }),
      };

      mockRepo.createQueryBuilder
        .mockReturnValueOnce(mockQueryBuilder)
        .mockReturnValueOnce(mockBalanceQueryBuilder);

      await service.getWalletHistory('u1', { from: '2026-12-01', to: '2026-12-19' });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.createdAt >= :from',
        { from: '2026-12-01' },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.createdAt <= :to',
        { to: '2026-12-19' },
      );
    });

    it('respects custom pagination parameters with limits', async () => {
      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      const mockBalanceQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ balance: '0' }),
      };

      mockRepo.createQueryBuilder
        .mockReturnValueOnce(mockQueryBuilder)
        .mockReturnValueOnce(mockBalanceQueryBuilder);

      await service.getWalletHistory('u1', {}, 3, 150);

      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(40);
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(100);
    });

    it('handles zero balance when no transactions', async () => {
      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      const mockBalanceQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ balance: null }),
      };

      mockRepo.createQueryBuilder
        .mockReturnValueOnce(mockQueryBuilder)
        .mockReturnValueOnce(mockBalanceQueryBuilder);

      const result = await service.getWalletHistory('u-no-txns');

      expect(result.runningBalance).toBe(0);
      expect(result.totalPages).toBe(0);
    });

    it('calculates correct totalPages', async () => {
      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 150]),
      };
      const mockBalanceQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ balance: '500' }),
      };

      mockRepo.createQueryBuilder
        .mockReturnValueOnce(mockQueryBuilder)
        .mockReturnValueOnce(mockBalanceQueryBuilder);

      const result = await service.getWalletHistory('u1', {}, 1, 50);

      expect(result.total).toBe(150);
      expect(result.totalPages).toBe(3);
    });
  });
});
