import { ArtistAnalyticsController } from '../ArtistAnalyticsController';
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

const mockBuildCsv = jest.fn();
jest.mock('../../services/Song/ArtistAnalyticsExportService', () => ({
  ArtistAnalyticsExportService: jest.fn().mockImplementation(() => ({
    buildCsv: (...args: unknown[]) => mockBuildCsv(...args),
  })),
}));

describe('ArtistAnalyticsController.exportCsv', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns 200 with CSV data and correct headers when artist is authenticated', async () => {
    const csvData = 'song,streams,revenue\nsong1,100,10.00\n';
    mockBuildCsv.mockResolvedValue(csvData);

    const req = createMockRequest({
      userId: 'artist-1',
      query: { window: '7d' },
    });
    const res = createMockResponse();

    await ArtistAnalyticsController.exportCsv(req, res as any);

    expect(mockBuildCsv).toHaveBeenCalledWith('artist-1', '7d');
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="artist-analytics-7d.csv"',
    );
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(csvData);
  });

  it('returns 401 when user is not authenticated', async () => {
    const req = createMockRequest({ query: { window: '30d' } });
    const res = createMockResponse();

    await ArtistAnalyticsController.exportCsv(req, res as any);

    assertErrorResponse(res, {
      status: 401,
      message: 'User not authenticated',
    });
    expect(mockBuildCsv).not.toHaveBeenCalled();
  });

  it('supports all-time window', async () => {
    const csvData = 'song,total_streams,total_revenue\n';
    mockBuildCsv.mockResolvedValue(csvData);

    const req = createMockRequest({
      userId: 'artist-2',
      query: { window: 'all-time' },
    });
    const res = createMockResponse();

    await ArtistAnalyticsController.exportCsv(req, res as any);

    expect(mockBuildCsv).toHaveBeenCalledWith('artist-2', 'all-time');
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('propagates service errors through handleError', async () => {
    mockBuildCsv.mockRejectedValue(AppError.internal('CSV generation failed'));

    const req = createMockRequest({
      userId: 'artist-3',
      query: { window: '90d' },
    });
    const res = createMockResponse();

    await ArtistAnalyticsController.exportCsv(req, res as any);

    assertErrorResponse(res, { status: 500 });
    expect(mockBuildCsv).toHaveBeenCalledWith('artist-3', '90d');
  });

  it('handles missing window parameter using service default', async () => {
    const csvData = 'song,streams\n';
    mockBuildCsv.mockResolvedValue(csvData);

    const req = createMockRequest({
      userId: 'artist-4',
      query: {},
    });
    const res = createMockResponse();

    await ArtistAnalyticsController.exportCsv(req, res as any);

    expect(mockBuildCsv).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
