import 'reflect-metadata';
import { Request, Response } from 'express';
import { AppError } from '../../errors/AppError';
import { Comment } from '../../entities/Comment';
import { CommentReaction, ReactionType } from '../../entities/CommentReaction';

const mockFind = jest.fn();
const mockFindOneBy = jest.fn();
const mockRemove = jest.fn();
const mockCreate = jest.fn();
const mockSave = jest.fn();
const mockGetRepository = jest.fn();

const mockReactionRepository = {
  find: mockFind,
  findOneBy: mockFindOneBy,
  remove: mockRemove,
  create: mockCreate,
  save: mockSave,
};
const mockCommentRepository = { findOneBy: jest.fn() };

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: mockGetRepository },
}));

import { CommentReactionController } from '../CommentReactionController';

function createRequest(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    params: { id: 'comment-1' },
    path: '/api/comments/comment-1/reactions',
    user: { id: 'user-1' },
    ...overrides,
  } as unknown as Request;
}

function createResponse(): Response & { status: jest.Mock; json: jest.Mock } {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as Response & { status: jest.Mock; json: jest.Mock };
}

describe('CommentReactionController', () => {
  let controller: CommentReactionController;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetRepository.mockImplementation((entity: unknown) =>
      entity === Comment ? mockCommentRepository : mockReactionRepository,
    );
    controller = new CommentReactionController();
  });

  describe('getReactions', () => {
    it('groups reaction counts and users by reaction type', async () => {
      const reactedAt = new Date('2026-01-01T00:00:00.000Z');
      mockFind.mockResolvedValue([
        { type: ReactionType.LIKE, userId: 'user-1', createdAt: reactedAt },
        { type: ReactionType.LIKE, userId: 'user-2', createdAt: reactedAt },
        { type: ReactionType.HEART, userId: 'user-3', createdAt: reactedAt },
      ]);
      const req = createRequest();
      const res = createResponse();

      await controller.getReactions(req, res);

      expect(mockGetRepository).toHaveBeenCalledWith(CommentReaction);
      expect(mockFind).toHaveBeenCalledWith({
        where: { commentId: 'comment-1' },
        relations: ['user'],
        order: { createdAt: 'ASC' },
      });
      expect(res.json).toHaveBeenCalledWith({
        reactions: expect.arrayContaining([
          {
            type: ReactionType.LIKE,
            count: 2,
            users: [
              { id: 'user-1', reactedAt },
              { id: 'user-2', reactedAt },
            ],
          },
          {
            type: ReactionType.HEART,
            count: 1,
            users: [{ id: 'user-3', reactedAt }],
          },
        ]),
      });
    });

    it('maps repository failures to an application error response', async () => {
      mockFind.mockRejectedValue(AppError.database('Database unavailable'));
      const res = createResponse();

      await controller.getReactions(createRequest(), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: 'Database unavailable' }),
      );
    });
  });

  describe('toggleReaction', () => {
    it('rejects unauthenticated and invalid requests without querying repositories', async () => {
      const unauthenticatedResponse = createResponse();
      await controller.toggleReaction(
        createRequest({ user: undefined, body: { type: ReactionType.LIKE } }),
        unauthenticatedResponse,
      );
      expect(unauthenticatedResponse.status).toHaveBeenCalledWith(401);
      expect(mockGetRepository).not.toHaveBeenCalled();

      const invalidResponse = createResponse();
      await controller.toggleReaction(createRequest({ body: { type: 'laugh' } }), invalidResponse);
      expect(invalidResponse.status).toHaveBeenCalledWith(400);
      expect(mockGetRepository).not.toHaveBeenCalled();
    });

    it('returns 404 when the requested comment does not exist', async () => {
      mockCommentRepository.findOneBy.mockResolvedValue(null);
      const res = createResponse();

      await controller.toggleReaction(
        createRequest({ body: { type: ReactionType.LIKE } }),
        res,
      );

      expect(mockGetRepository).toHaveBeenCalledWith(Comment);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('adds a reaction when the user has not already reacted with that type', async () => {
      const reaction = { id: 'reaction-1' };
      mockCommentRepository.findOneBy.mockResolvedValue({ id: 'comment-1' });
      mockFindOneBy.mockResolvedValue(null);
      mockCreate.mockReturnValue(reaction);
      mockSave.mockResolvedValue(reaction);
      const res = createResponse();

      await controller.toggleReaction(
        createRequest({ body: { type: ReactionType.FIRE } }),
        res,
      );

      expect(mockFindOneBy).toHaveBeenCalledWith({
        userId: 'user-1',
        commentId: 'comment-1',
        type: ReactionType.FIRE,
      });
      expect(mockSave).toHaveBeenCalledWith(reaction);
      expect(res.json).toHaveBeenCalledWith({
        added: true,
        type: ReactionType.FIRE,
        id: 'reaction-1',
      });
    });

    it('removes an existing reaction when toggled again', async () => {
      const reaction = { id: 'reaction-1' };
      mockCommentRepository.findOneBy.mockResolvedValue({ id: 'comment-1' });
      mockFindOneBy.mockResolvedValue(reaction);
      const res = createResponse();

      await controller.toggleReaction(
        createRequest({ body: { type: ReactionType.HEART } }),
        res,
      );

      expect(mockRemove).toHaveBeenCalledWith(reaction);
      expect(res.json).toHaveBeenCalledWith({ removed: true, type: ReactionType.HEART });
      expect(mockSave).not.toHaveBeenCalled();
    });
  });
});
