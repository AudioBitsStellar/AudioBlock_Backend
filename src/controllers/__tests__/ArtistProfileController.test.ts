import 'reflect-metadata';
import { Request, Response } from 'express';
import { AppError } from '../../errors/AppError';

const mockUpdateArtistProfile = jest.fn();
const mockApplyForVerification = jest.fn();
const mockGetMyVerification = jest.fn();
const mockGetVerificationBadge = jest.fn();
const mockFollowArtist = jest.fn();
const mockUnfollowArtist = jest.fn();
const mockGetFollowers = jest.fn();
const mockGetFollowing = jest.fn();
const mockGetFeed = jest.fn();
const mockArtistProfileService = {
  updateArtistProfile: mockUpdateArtistProfile,
  applyForVerification: mockApplyForVerification,
  getMyVerification: mockGetMyVerification,
  getVerificationBadge: mockGetVerificationBadge,
  followArtist: mockFollowArtist,
  unfollowArtist: mockUnfollowArtist,
  getFollowers: mockGetFollowers,
  getFollowing: mockGetFollowing,
  getFeed: mockGetFeed,
};

jest.mock('../../services/ArtistProfileService', () => ({
  ArtistProfileService: jest.fn().mockImplementation(() => mockArtistProfileService),
}));

import { ArtistProfileController } from '../ArtistProfileController';

function createRequest(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    params: {},
    query: {},
    path: '/api/artist/profile',
    user: { id: 'artist-1' },
    ...overrides,
  } as unknown as Request;
}

function createResponse(): Response & { status: jest.Mock; json: jest.Mock } {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as Response & { status: jest.Mock; json: jest.Mock };
}

describe('ArtistProfileController', () => {
  let controller: ArtistProfileController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ArtistProfileController();
  });

  describe('updateProfile', () => {
    it('validates and updates an authenticated artist profile', async () => {
      const profile = { id: 'artist-1', username: 'new-artist' };
      mockUpdateArtistProfile.mockResolvedValue(profile);
      const req = createRequest({ body: { username: 'new-artist', bio: 'Music maker' } });
      const res = createResponse();

      await controller.updateProfile(req, res);

      expect(mockUpdateArtistProfile).toHaveBeenCalledWith(
        'artist-1',
        expect.objectContaining({ username: 'new-artist', bio: 'Music maker' }),
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: profile });
    });

    it('returns 400 for invalid profile data without calling the service', async () => {
      const req = createRequest({ body: { username: '' } });
      const res = createResponse();

      await controller.updateProfile(req, res);

      expect(mockUpdateArtistProfile).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: 'Validation failed',
          type: 'VALIDATION_FAILED',
          details: expect.arrayContaining([expect.objectContaining({ field: 'username' })]),
        }),
      );
    });

    it('rejects an unauthenticated profile update', async () => {
      const req = createRequest({ user: undefined });
      const res = createResponse();

      await controller.updateProfile(req, res);

      expect(mockUpdateArtistProfile).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  describe('verification methods', () => {
    it('submits a verification application', async () => {
      const verification = { id: 'verification-1' };
      mockApplyForVerification.mockResolvedValue(verification);
      const req = createRequest({
        body: {
          displayNameProof: 'Artist profile',
          socialLinks: ['https://example.com'],
          musicLinks: ['https://music.example.com'],
          notes: 'Additional details',
        },
      });
      const res = createResponse();

      await controller.applyForVerification(req, res);

      expect(mockApplyForVerification).toHaveBeenCalledWith('artist-1', {
        displayNameProof: 'Artist profile',
        socialLinks: ['https://example.com'],
        musicLinks: ['https://music.example.com'],
        notes: 'Additional details',
      });
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        message: 'Verification application submitted successfully',
        verification,
      });
    });

    it('returns the caller verification and a public profile badge', async () => {
      const verification = { id: 'verification-1' };
      const badge = { verified: true, level: 'artist' };
      mockGetMyVerification.mockResolvedValue(verification);
      mockGetVerificationBadge.mockResolvedValue(badge);
      const ownResponse = createResponse();

      await controller.getMyVerification(createRequest(), ownResponse);

      expect(mockGetMyVerification).toHaveBeenCalledWith('artist-1');
      expect(ownResponse.status).toHaveBeenCalledWith(200);
      expect(ownResponse.json).toHaveBeenCalledWith({ verification });

      const publicResponse = createResponse();
      await controller.getVerificationBadge(
        createRequest({ params: { id: 'artist-2' } }),
        publicResponse,
      );

      expect(mockGetVerificationBadge).toHaveBeenCalledWith('artist-2');
      expect(publicResponse.json).toHaveBeenCalledWith({ userId: 'artist-2', ...badge });
    });

    it('maps verification service errors and rejects unauthenticated submissions', async () => {
      mockApplyForVerification.mockRejectedValue(AppError.conflict('Application already exists'));
      const res = createResponse();

      await controller.applyForVerification(createRequest(), res);

      expect(res.status).toHaveBeenCalledWith(409);

      const unauthenticatedResponse = createResponse();
      await controller.getMyVerification(
        createRequest({ user: undefined }),
        unauthenticatedResponse,
      );

      expect(unauthenticatedResponse.status).toHaveBeenCalledWith(401);
      expect(mockGetMyVerification).not.toHaveBeenCalled();
    });
  });

  describe('follow and feed methods', () => {
    it('follows and unfollows an artist', async () => {
      const followResult = { following: true };
      mockFollowArtist.mockResolvedValue(followResult);
      mockUnfollowArtist.mockResolvedValue({ following: false });
      const followResponse = createResponse();

      await controller.followArtist(
        createRequest({ params: { id: 'artist-2' } }),
        followResponse,
      );

      expect(mockFollowArtist).toHaveBeenCalledWith('artist-1', 'artist-2');
      expect(followResponse.json).toHaveBeenCalledWith({ success: true, data: followResult });

      const unfollowResponse = createResponse();
      await controller.unfollowArtist(
        createRequest({ params: { id: 'artist-2' } }),
        unfollowResponse,
      );

      expect(mockUnfollowArtist).toHaveBeenCalledWith('artist-1', 'artist-2');
      expect(unfollowResponse.status).toHaveBeenCalledWith(200);
    });

    it('paginates and caps follower and following results', async () => {
      const result = { users: [], total: 0 };
      mockGetFollowers.mockResolvedValue(result);
      mockGetFollowing.mockResolvedValue(result);
      const followersResponse = createResponse();

      await controller.getFollowers(
        createRequest({ params: { id: 'artist-2' }, query: { page: '2', limit: '200' } }),
        followersResponse,
      );

      expect(mockGetFollowers).toHaveBeenCalledWith('artist-2', 2, 100);
      expect(followersResponse.json).toHaveBeenCalledWith({ success: true, ...result });

      const followingResponse = createResponse();
      await controller.getFollowing(
        createRequest({ params: { id: 'artist-2' } }),
        followingResponse,
      );

      expect(mockGetFollowing).toHaveBeenCalledWith('artist-2', 1, 20);
    });

    it('requires authentication for the personalized feed and maps service errors', async () => {
      const unauthenticatedResponse = createResponse();
      await controller.getFeed(createRequest({ user: undefined }), unauthenticatedResponse);
      expect(unauthenticatedResponse.status).toHaveBeenCalledWith(401);
      expect(mockGetFeed).not.toHaveBeenCalled();

      mockGetFeed.mockRejectedValue(AppError.notFound('Feed unavailable'));
      const res = createResponse();
      await controller.getFeed(createRequest(), res);

      expect(mockGetFeed).toHaveBeenCalledWith('artist-1', 1, 20);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });
});
