import { AlbumController } from '../AlbumController';
import {
  createMockRequest,
  createMockResponse,
  assertSuccessResponse,
  assertErrorResponse,
} from '../../../tests/helpers';
import { AppError } from '../../errors/AppError';

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { incr: jest.fn(), expire: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() },
}));

const mockFindPaginated = jest.fn();
jest.mock('../../services/AlbumService', () => ({
  AlbumService: jest.fn().mockImplementation(() => ({
    findPaginated: (...args: unknown[]) => mockFindPaginated(...args),
  })),
}));

describe('AlbumController.list', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns paginated albums with defaults (page=1, limit=20)', async () => {
    const mockData = {
      data: [
        { id: 'album-1', title: 'Album 1' },
        { id: 'album-2', title: 'Album 2' },
      ],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
    };
    mockFindPaginated.mockResolvedValue(mockData);

    const req = createMockRequest({ query: {} });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    expect(mockFindPaginated).toHaveBeenCalledWith(1, 20, undefined);
    assertSuccessResponse(res, {
      status: 200,
      data: {
        data: mockData.data,
        pagination: mockData.pagination,
      },
    });
  });

  it('returns paginated albums filtered by artist', async () => {
    const mockData = {
      data: [{ id: 'album-1', title: 'Album 1', artistId: 'artist-1' }],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };
    mockFindPaginated.mockResolvedValue(mockData);

    const req = createMockRequest({
      query: { artistId: 'artist-1' },
    });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    expect(mockFindPaginated).toHaveBeenCalledWith(1, 20, 'artist-1');
    assertSuccessResponse(res, { status: 200 });
  });

  it('respects custom page and limit parameters', async () => {
    const mockData = {
      data: [],
      pagination: { page: 2, limit: 50, total: 0, totalPages: 0 },
    };
    mockFindPaginated.mockResolvedValue(mockData);

    const req = createMockRequest({
      query: { page: '2', limit: '50' },
    });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    expect(mockFindPaginated).toHaveBeenCalledWith(2, 50, undefined);
    assertSuccessResponse(res, { status: 200 });
  });

  it('caps limit at 100 even if higher limit is requested', async () => {
    const mockData = {
      data: [],
      pagination: { page: 1, limit: 100, total: 0, totalPages: 0 },
    };
    mockFindPaginated.mockResolvedValue(mockData);

    const req = createMockRequest({
      query: { limit: '200' },
    });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    expect(mockFindPaginated).toHaveBeenCalledWith(1, 100, undefined);
  });

  it('returns 400 when page is not a positive integer', async () => {
    const req = createMockRequest({ query: { page: 'invalid' } });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    assertErrorResponse(res, {
      status: 400,
      message: /must be a positive integer/,
    });
    expect(mockFindPaginated).not.toHaveBeenCalled();
  });

  it('returns 400 when page is 0 or negative', async () => {
    const req = createMockRequest({ query: { page: '0' } });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    assertErrorResponse(res, {
      status: 400,
      message: /must be a positive integer/,
    });
  });

  it('returns 400 when limit is not a positive integer', async () => {
    const req = createMockRequest({ query: { limit: 'abc' } });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    assertErrorResponse(res, { status: 400 });
    expect(mockFindPaginated).not.toHaveBeenCalled();
  });

  it('trims whitespace from artistId', async () => {
    const mockData = {
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    };
    mockFindPaginated.mockResolvedValue(mockData);

    const req = createMockRequest({
      query: { artistId: '  artist-1  ' },
    });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    expect(mockFindPaginated).toHaveBeenCalledWith(1, 20, 'artist-1');
  });

  it('ignores empty artistId after trimming', async () => {
    const mockData = {
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    };
    mockFindPaginated.mockResolvedValue(mockData);

    const req = createMockRequest({
      query: { artistId: '   ' },
    });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    expect(mockFindPaginated).toHaveBeenCalledWith(1, 20, undefined);
  });

  it('propagates service errors through handleError', async () => {
    mockFindPaginated.mockRejectedValue(AppError.internal('Database error'));

    const req = createMockRequest({ query: { page: '1', limit: '20' } });
    const res = createMockResponse();

    await AlbumController.list(req, res as any);

    assertErrorResponse(res, { status: 500 });
  });
});
