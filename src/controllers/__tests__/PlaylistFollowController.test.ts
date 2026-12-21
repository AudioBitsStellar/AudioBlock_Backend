import 'reflect-metadata';
import { Request, Response } from 'express';
import { AppError } from '../../errors/AppError';
import { PlaylistFollow } from '../../entities/PlaylistFollow';

const mockFindOne = jest.fn();
const mockFind = jest.fn();
const mockCreate = jest.fn();
const mockSave = jest.fn();
const mockRemove = jest.fn();
const mockGetRepository = jest.fn();

const mockRepository = {
  findOne: mockFindOne,
  find: mockFind,
  create: mockCreate,
  save: mockSave,
  remove: mockRemove,
};

jest.mock('../../config/data-source', () => ({
  AppDataSource: { getRepository: mockGetRepository },
}));

import { PlaylistFollowController } from '../PlaylistFollowController';

function createRequest(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    params: {},
    path: '/api/playlist-follows',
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

describe('PlaylistFollowController', () => {
  let controller: PlaylistFollowController;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetRepository.mockReturnValue(mockRepository);
    controller = new PlaylistFollowController();
  });

  describe('follow', () => {
    it('creates a follow for an authenticated user', async () => {
      const follow = { id: 'follow-1', userId: 'user-1', playlistId: 'playlist-1' };
      mockFindOne.mockResolvedValue(null);
      mockCreate.mockReturnValue(follow);
      mockSave.mockResolvedValue(follow);
      const req = createRequest({ body: { playlistId: 'playlist-1' } });
      const res = createResponse();

      await controller.follow(req, res);

      expect(mockGetRepository).toHaveBeenCalledWith(PlaylistFollow);
      expect(mockFindOne).toHaveBeenCalledWith({
        where: { userId: 'user-1', playlistId: 'playlist-1' },
      });
      expect(mockSave).toHaveBeenCalledWith(follow);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ follow });
    });

    it('returns an existing follow without creating a duplicate', async () => {
      const follow = { id: 'follow-1' };
      mockFindOne.mockResolvedValue(follow);
      const req = createRequest({ body: { playlistId: 'playlist-1' } });
      const res = createResponse();

      await controller.follow(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ follow });
      expect(mockSave).not.toHaveBeenCalled();
    });

    it('rejects unauthenticated or incomplete follow requests', async () => {
      const unauthenticatedResponse = createResponse();
      await controller.follow(
        createRequest({ user: undefined, body: { playlistId: 'playlist-1' } }),
        unauthenticatedResponse,
      );

      expect(unauthenticatedResponse.status).toHaveBeenCalledWith(401);
      expect(mockGetRepository).not.toHaveBeenCalled();

      const invalidResponse = createResponse();
      await controller.follow(createRequest({ body: {} }), invalidResponse);

      expect(invalidResponse.status).toHaveBeenCalledWith(400);
      expect(mockGetRepository).not.toHaveBeenCalled();
    });
  });

  describe('unfollow', () => {
    it('returns 404 when the user does not follow the playlist', async () => {
      mockFindOne.mockResolvedValue(null);
      const req = createRequest({ params: { playlistId: 'playlist-1' } });
      const res = createResponse();

      await controller.unfollow(req, res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(mockRemove).not.toHaveBeenCalled();
    });

    it('removes an existing follow', async () => {
      const follow = { id: 'follow-1' };
      mockFindOne.mockResolvedValue(follow);
      const req = createRequest({ params: { playlistId: 'playlist-1' } });
      const res = createResponse();

      await controller.unfollow(req, res);

      expect(mockRemove).toHaveBeenCalledWith(follow);
      expect(res.json).toHaveBeenCalledWith({ deleted: true });
    });
  });

  describe('getFollowers and getMyFollows', () => {
    it('returns follower users and their count', async () => {
      const follows = [{ user: { id: 'user-2' } }, { user: { id: 'user-3' } }];
      mockFind.mockResolvedValue(follows);
      const req = createRequest({ params: { playlistId: 'playlist-1' } });
      const res = createResponse();

      await controller.getFollowers(req, res);

      expect(mockFind).toHaveBeenCalledWith({
        where: { playlistId: 'playlist-1' },
        relations: ['user'],
      });
      expect(res.json).toHaveBeenCalledWith({
        followers: [{ id: 'user-2' }, { id: 'user-3' }],
        count: 2,
      });
    });

    it('returns the authenticated user playlists and requires authentication', async () => {
      const follows = [{ playlist: { id: 'playlist-1' } }];
      mockFind.mockResolvedValue(follows);
      const req = createRequest();
      const res = createResponse();

      await controller.getMyFollows(req, res);

      expect(res.json).toHaveBeenCalledWith({ playlists: [{ id: 'playlist-1' }] });

      const unauthenticatedResponse = createResponse();
      await controller.getMyFollows(createRequest({ user: undefined }), unauthenticatedResponse);

      expect(unauthenticatedResponse.status).toHaveBeenCalledWith(401);
    });

    it('maps repository errors to the application error status', async () => {
      mockFind.mockRejectedValue(AppError.database('Database unavailable'));
      const req = createRequest({ params: { playlistId: 'playlist-1' } });
      const res = createResponse();

      await controller.getFollowers(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, message: 'Database unavailable' }),
      );
    });
  });
});
