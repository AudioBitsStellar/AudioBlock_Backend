import { AiController } from '../AiController';
import {
  createMockRequest,
  createMockResponse,
  assertSuccessResponse,
  assertErrorResponse,
} from '../../../tests/helpers';
import { AppError } from '../../errors/AppError';
import { HTTP_STATUS } from '../../config/constants';

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { incr: jest.fn(), expire: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() },
}));

const mockRequestGeneration = jest.fn();
const mockGetRecord = jest.fn();
jest.mock('../../services/AI/AiGenerationService', () => ({
  AiGenerationService: jest.fn().mockImplementation(() => ({
    requestGeneration: (...args: unknown[]) => mockRequestGeneration(...args),
    getRecord: (...args: unknown[]) => mockGetRecord(...args),
  })),
}));

describe('AiController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('requestCoverArt', () => {
    it('returns 201 with generation record when successfully created', async () => {
      const record = { id: 'gen-1', type: 'coverArt', status: 'pending', songId: 'song-1' };
      mockRequestGeneration.mockResolvedValue(record);

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'song-1' },
      });
      const res = createMockResponse();

      await controller.requestCoverArt(req, res as any);

      expect(mockRequestGeneration).toHaveBeenCalledWith('coverArt', 'song-1', 'user-1');
      expect(res.status).toHaveBeenCalledWith(HTTP_STATUS.CREATED);
      assertSuccessResponse(res, { data: record });
    });

    it('returns 400 when song ID is invalid', async () => {
      mockRequestGeneration.mockRejectedValue(AppError.validation('Invalid song ID'));

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'invalid-id' },
      });
      const res = createMockResponse();

      await controller.requestCoverArt(req, res as any);

      assertErrorResponse(res, { status: 400 });
    });

    it('propagates service errors', async () => {
      mockRequestGeneration.mockRejectedValue(AppError.internal('Service error'));

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'song-1' },
      });
      const res = createMockResponse();

      await controller.requestCoverArt(req, res as any);

      assertErrorResponse(res, { status: 500 });
    });
  });

  describe('requestDescription', () => {
    it('returns 201 with generation record when successfully created', async () => {
      const record = { id: 'gen-2', type: 'descriptions', status: 'pending', songId: 'song-1' };
      mockRequestGeneration.mockResolvedValue(record);

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'song-1' },
      });
      const res = createMockResponse();

      await controller.requestDescription(req, res as any);

      expect(mockRequestGeneration).toHaveBeenCalledWith('descriptions', 'song-1', 'user-1');
      expect(res.status).toHaveBeenCalledWith(HTTP_STATUS.CREATED);
      assertSuccessResponse(res, { data: record });
    });

    it('returns 404 when song not found', async () => {
      mockRequestGeneration.mockRejectedValue(AppError.notFound('Song not found'));

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'missing-song' },
      });
      const res = createMockResponse();

      await controller.requestDescription(req, res as any);

      assertErrorResponse(res, { status: 404 });
    });
  });

  describe('requestLyricsTranscription', () => {
    it('returns 201 when rights confirmed in body', async () => {
      const record = {
        id: 'gen-3',
        type: 'lyricsTranscription',
        status: 'pending',
        songId: 'song-1',
      };
      mockRequestGeneration.mockResolvedValue(record);

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'song-1' },
        body: { rightsConfirmed: true },
      });
      const res = createMockResponse();

      await controller.requestLyricsTranscription(req, res as any);

      expect(mockRequestGeneration).toHaveBeenCalledWith('lyricsTranscription', 'song-1', 'user-1', {
        rightsConfirmed: true,
      });
      expect(res.status).toHaveBeenCalledWith(HTTP_STATUS.CREATED);
    });

    it('passes rightsConfirmed false from body', async () => {
      const record = { id: 'gen-4', type: 'lyricsTranscription', songId: 'song-1' };
      mockRequestGeneration.mockResolvedValue(record);

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'song-1' },
        body: { rightsConfirmed: false },
      });
      const res = createMockResponse();

      await controller.requestLyricsTranscription(req, res as any);

      expect(mockRequestGeneration).toHaveBeenCalledWith('lyricsTranscription', 'song-1', 'user-1', {
        rightsConfirmed: false,
      });
    });

    it('passes undefined rightsConfirmed when body is missing', async () => {
      const record = { id: 'gen-5', type: 'lyricsTranscription' };
      mockRequestGeneration.mockResolvedValue(record);

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'song-1' },
        body: {},
      });
      const res = createMockResponse();

      await controller.requestLyricsTranscription(req, res as any);

      expect(mockRequestGeneration).toHaveBeenCalledWith('lyricsTranscription', 'song-1', 'user-1', {
        rightsConfirmed: undefined,
      });
    });

    it('returns 403 when rights not confirmed', async () => {
      mockRequestGeneration.mockRejectedValue(AppError.forbidden('Rights must be confirmed'));

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { songId: 'song-1' },
        body: { rightsConfirmed: false },
      });
      const res = createMockResponse();

      await controller.requestLyricsTranscription(req, res as any);

      assertErrorResponse(res, { status: 403 });
    });
  });

  describe('getGeneration', () => {
    it('returns 200 with generation record when found', async () => {
      const record = {
        id: 'gen-1',
        type: 'coverArt',
        status: 'completed',
        result: 'ipfs-hash',
      };
      mockGetRecord.mockResolvedValue(record);

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { id: 'gen-1' },
      });
      const res = createMockResponse();

      await controller.getGeneration(req, res as any);

      expect(mockGetRecord).toHaveBeenCalledWith('gen-1', 'user-1');
      expect(res.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
      assertSuccessResponse(res, { data: record });
    });

    it('returns 404 when generation not found', async () => {
      mockGetRecord.mockRejectedValue(AppError.notFound('Generation not found'));

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { id: 'missing-gen' },
      });
      const res = createMockResponse();

      await controller.getGeneration(req, res as any);

      assertErrorResponse(res, { status: 404 });
    });

    it('returns 403 when user does not own the generation', async () => {
      mockGetRecord.mockRejectedValue(AppError.forbidden('Access denied'));

      const controller = new AiController();
      const req = createMockRequest({
        userId: 'user-1',
        params: { id: 'gen-2' },
      });
      const res = createMockResponse();

      await controller.getGeneration(req, res as any);

      assertErrorResponse(res, { status: 403 });
    });
  });
});
