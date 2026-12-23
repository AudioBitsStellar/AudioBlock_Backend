import 'reflect-metadata';
import { Request, Response, NextFunction } from 'express';
import { AIStudioController, requireAiStudioEnabled } from '../controllers/AIStudioController';
import { AiGenerationService } from '../services/AI/AiGenerationService';
import { TagSuggestionService } from '../services/TagSuggestionService';
import { TweetDraftService } from '../services/TweetDraftService';
import AppDataSource from '../config/db';
import { User } from '../entities/User';
import { AiGenerationRecord } from '../entities/AiGenerationRecord';
import { AppError } from '../errors/AppError';
import { HTTP_STATUS } from '../config/constants';

jest.mock('../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));
jest.mock('../services/AI/AiGenerationService');
jest.mock('../services/TagSuggestionService');
jest.mock('../services/TweetDraftService');

describe('AIStudioController', () => {
  let controller: AIStudioController;
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;
  let mockUserRepo: any;
  let mockAiGenerationRepo: any;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new AIStudioController();

    mockUserRepo = {
      findOneBy: jest.fn(),
      save: jest.fn(),
    };
    mockAiGenerationRepo = {
      find: jest.fn(),
    };

    (AppDataSource.getRepository as jest.Mock).mockImplementation((entity: any) => {
      if (entity === User) return mockUserRepo;
      if (entity === AiGenerationRecord) return mockAiGenerationRepo;
      return mockUserRepo;
    });

    mockReq = {
      user: { id: 'user-123' },
      query: {},
      params: {},
      body: {},
    } as unknown as Request;

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;

    mockNext = jest.fn();
  });

  describe('requireAiStudioEnabled Middleware', () => {
    it('calls next when user has AI Studio enabled', async () => {
      const user = { id: 'user-123', aiStudioEnabled: true };
      mockUserRepo.findOneBy.mockResolvedValue(user);
      (mockReq as any).user = { id: 'user-123' };

      await requireAiStudioEnabled(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('returns error when user not authenticated', async () => {
      (mockReq as any).user = undefined;

      await requireAiStudioEnabled(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalled();
    });

    it('returns error when user not found', async () => {
      mockUserRepo.findOneBy.mockResolvedValue(null);

      await requireAiStudioEnabled(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalled();
    });

    it('returns error when AI Studio is disabled', async () => {
      const user = { id: 'user-123', aiStudioEnabled: false };
      mockUserRepo.findOneBy.mockResolvedValue(user);

      await requireAiStudioEnabled(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalled();
    });
  });

  describe('getStatus', () => {
    it('returns AI Studio status when user exists', async () => {
      const user = { id: 'user-123', aiStudioEnabled: true };
      mockUserRepo.findOneBy.mockResolvedValue(user);

      await controller.getStatus(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { aiStudioEnabled: true },
      });
    });

    it('returns AI Studio disabled status', async () => {
      const user = { id: 'user-123', aiStudioEnabled: false };
      mockUserRepo.findOneBy.mockResolvedValue(user);

      await controller.getStatus(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { aiStudioEnabled: false },
      });
    });

    it('handles user not found error', async () => {
      mockUserRepo.findOneBy.mockResolvedValue(null);

      await controller.getStatus(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalled();
    });
  });

  describe('setEnabled', () => {
    it('enables AI Studio for user', async () => {
      const user = { id: 'user-123', aiStudioEnabled: false };
      mockUserRepo.findOneBy.mockResolvedValue(user);
      mockUserRepo.save.mockResolvedValue({ ...user, aiStudioEnabled: true });
      mockReq.body = { enabled: true };

      await controller.setEnabled(mockReq as Request, mockRes as Response);

      expect(mockUserRepo.save).toHaveBeenCalledWith(expect.objectContaining({ aiStudioEnabled: true }));
      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: { aiStudioEnabled: true },
        })
      );
    });

    it('disables AI Studio for user', async () => {
      const user = { id: 'user-123', aiStudioEnabled: true };
      mockUserRepo.findOneBy.mockResolvedValue(user);
      mockUserRepo.save.mockResolvedValue({ ...user, aiStudioEnabled: false });
      mockReq.body = { enabled: false };

      await controller.setEnabled(mockReq as Request, mockRes as Response);

      expect(mockUserRepo.save).toHaveBeenCalledWith(expect.objectContaining({ aiStudioEnabled: false }));
      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
    });

    it('rejects non-boolean enabled value', async () => {
      mockReq.body = { enabled: 'true' };

      await controller.setEnabled(mockReq as Request, mockRes as Response);

      expect(mockUserRepo.save).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalled();
    });

    it('handles user not found error', async () => {
      mockUserRepo.findOneBy.mockResolvedValue(null);
      mockReq.body = { enabled: true };

      await controller.setEnabled(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalled();
    });
  });

  describe('getOverview', () => {
    it('returns AI generations and tweet drafts', async () => {
      const aiRecords = [
        { id: 'gen-1', userId: 'user-123', createdAt: new Date() },
      ];
      const drafts = [
        { id: 'draft-1', userId: 'user-123' },
      ];

      mockAiGenerationRepo.find.mockResolvedValue(aiRecords);
      (TweetDraftService.prototype.listDrafts as jest.Mock).mockResolvedValue(drafts);

      await controller.getOverview(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { generations: aiRecords, tweetDrafts: drafts },
      });
    });

    it('handles empty generations and drafts', async () => {
      mockAiGenerationRepo.find.mockResolvedValue([]);
      (TweetDraftService.prototype.listDrafts as jest.Mock).mockResolvedValue([]);

      await controller.getOverview(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { generations: [], tweetDrafts: [] },
      });
    });
  });

  describe('requestCoverArt', () => {
    it('requests cover art generation and returns record', async () => {
      const mockRecord = { id: 'gen-1', type: 'coverArt', songId: 'song-1', userId: 'user-123' };
      mockReq.params = { songId: 'song-1' };
      (AiGenerationService.prototype.requestGeneration as jest.Mock).mockResolvedValue(mockRecord);

      await controller.requestCoverArt(mockReq as Request, mockRes as Response);

      expect(AiGenerationService.prototype.requestGeneration).toHaveBeenCalledWith(
        'coverArt',
        'song-1',
        'user-123'
      );
      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.CREATED);
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: mockRecord });
    });

    it('handles generation service error', async () => {
      mockReq.params = { songId: 'song-1' };
      (AiGenerationService.prototype.requestGeneration as jest.Mock).mockRejectedValue(
        new Error('Generation failed')
      );

      await controller.requestCoverArt(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalled();
    });
  });

  describe('requestDescription', () => {
    it('requests description generation', async () => {
      const mockRecord = { id: 'gen-2', type: 'descriptions', songId: 'song-1', userId: 'user-123' };
      mockReq.params = { songId: 'song-1' };
      (AiGenerationService.prototype.requestGeneration as jest.Mock).mockResolvedValue(mockRecord);

      await controller.requestDescription(mockReq as Request, mockRes as Response);

      expect(AiGenerationService.prototype.requestGeneration).toHaveBeenCalledWith(
        'descriptions',
        'song-1',
        'user-123'
      );
      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.CREATED);
    });
  });

  describe('requestLyricsTranscription', () => {
    it('requests lyrics transcription with rights confirmation', async () => {
      const mockRecord = { id: 'gen-3', type: 'lyricsTranscription', songId: 'song-1', userId: 'user-123' };
      mockReq.params = { songId: 'song-1' };
      mockReq.body = { rightsConfirmed: true };
      (AiGenerationService.prototype.requestGeneration as jest.Mock).mockResolvedValue(mockRecord);

      await controller.requestLyricsTranscription(mockReq as Request, mockRes as Response);

      expect(AiGenerationService.prototype.requestGeneration).toHaveBeenCalledWith(
        'lyricsTranscription',
        'song-1',
        'user-123',
        { rightsConfirmed: true }
      );
      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.CREATED);
    });

    it('passes rights confirmation from request body', async () => {
      const mockRecord = { id: 'gen-3', type: 'lyricsTranscription', songId: 'song-1', userId: 'user-123' };
      mockReq.params = { songId: 'song-1' };
      mockReq.body = { rightsConfirmed: false };
      (AiGenerationService.prototype.requestGeneration as jest.Mock).mockResolvedValue(mockRecord);

      await controller.requestLyricsTranscription(mockReq as Request, mockRes as Response);

      expect(AiGenerationService.prototype.requestGeneration).toHaveBeenCalledWith(
        'lyricsTranscription',
        'song-1',
        'user-123',
        { rightsConfirmed: false }
      );
    });
  });

  describe('suggestTags', () => {
    it('suggests tags and genres for given title and description', async () => {
      const mockSuggestions = { tags: ['pop', 'indie'], genres: ['electronic'] };
      mockReq.body = { title: 'Test Song', description: 'A test song' };
      (mockReq as any).user = { id: 'user-123', username: 'testartist' };
      (TagSuggestionService.prototype.suggestTagsAndGenres as jest.Mock).mockResolvedValue(mockSuggestions);

      await controller.suggestTags(mockReq as Request, mockRes as Response);

      expect(TagSuggestionService.prototype.suggestTagsAndGenres).toHaveBeenCalledWith({
        title: 'Test Song',
        description: 'A test song',
        artistName: 'testartist',
      });
      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.OK);
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: mockSuggestions });
    });

    it('uses name fallback when username is not available', async () => {
      const mockSuggestions = { tags: ['pop'], genres: [] };
      mockReq.body = { title: 'Song', description: 'Description' };
      (mockReq as any).user = { id: 'user-123', name: 'Artist Name' };
      (TagSuggestionService.prototype.suggestTagsAndGenres as jest.Mock).mockResolvedValue(mockSuggestions);

      await controller.suggestTags(mockReq as Request, mockRes as Response);

      expect(TagSuggestionService.prototype.suggestTagsAndGenres).toHaveBeenCalledWith({
        title: 'Song',
        description: 'Description',
        artistName: 'Artist Name',
      });
    });
  });

  describe('createTweetDraft', () => {
    it('creates a tweet draft for given song', async () => {
      const mockDraft = { id: 'draft-1', userId: 'user-123', songId: 'song-1' };
      mockReq.body = { songId: 'song-1' };
      (TweetDraftService.prototype.createDraft as jest.Mock).mockResolvedValue(mockDraft);

      await controller.createTweetDraft(mockReq as Request, mockRes as Response);

      expect(TweetDraftService.prototype.createDraft).toHaveBeenCalledWith('user-123', 'song-1');
      expect(mockRes.status).toHaveBeenCalledWith(HTTP_STATUS.CREATED);
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: mockDraft });
    });

    it('handles draft creation error', async () => {
      mockReq.body = { songId: 'song-1' };
      (TweetDraftService.prototype.createDraft as jest.Mock).mockRejectedValue(
        new Error('Draft creation failed')
      );

      await controller.createTweetDraft(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalled();
    });
  });
});
