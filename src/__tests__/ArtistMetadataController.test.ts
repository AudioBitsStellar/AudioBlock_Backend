import 'reflect-metadata';
import { Request, Response } from 'express';
import { ArtistMetadataController } from '../controllers/ArtistMetadataController';

jest.mock('../services/ArtistMetadataService', () => ({
  ArtistMetadataService: jest.fn().mockImplementation(() => ({
    getArtistMetadata: jest.fn(),
    getArtistMetadataHtml: jest.fn(),
  })),
}));

jest.mock('../utils/helpers', () => ({
  handleError: jest.fn(),
}));

import { ArtistMetadataService } from '../services/ArtistMetadataService';
import { handleError } from '../utils/helpers';

function mockReq(overrides: Record<string, unknown> = {}): Request {
  return { params: {}, query: {}, ...overrides } as unknown as Request;
}

function mockRes(): {
  res: Response;
  json: jest.Mock;
  status: jest.Mock;
  setHeader: jest.Mock;
  send: jest.Mock;
} {
  const json = jest.fn();
  const status = jest.fn().mockReturnThis();
  const setHeader = jest.fn();
  const send = jest.fn().mockReturnThis();
  return {
    res: { json, status, setHeader, send } as unknown as Response,
    json,
    status,
    setHeader,
    send,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('ArtistMetadataController.getMetadata', () => {
  it('returns 400 when artistId is not provided', async () => {
    const req = mockReq({ params: {}, query: {} });
    const { res, status, json } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({
      success: false,
      message: 'artistId is required',
    });
  });

  it('returns artist metadata with 200 status when artistId is provided in params.id', async () => {
    const mockMetadata = {
      openGraph: {
        title: 'John Doe',
        description: 'Music Artist',
        image: 'https://example.com/image.jpg',
        url: 'https://example.com/artists/artist-1',
        type: 'profile',
      },
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'MusicGroup',
        name: 'John Doe',
        description: 'Music Artist',
        image: 'https://example.com/image.jpg',
        url: 'https://example.com/artists/artist-1',
      },
      profile: {
        id: 'artist-1',
        username: 'johndoe',
        name: 'John Doe',
        bio: 'Music Artist',
        profileImage: 'https://example.com/image.jpg',
      },
    };

    const mockServiceInstance = { getArtistMetadata: jest.fn().mockResolvedValue(mockMetadata) };
    (ArtistMetadataService as jest.Mock).mockReturnValue(mockServiceInstance);

    const req = mockReq({ params: { id: 'artist-1' }, query: {} });
    const { res, status, json } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ success: true, data: mockMetadata });
  });

  it('returns artist metadata with 200 status when artistId is provided in params.artistId', async () => {
    const mockMetadata = {
      openGraph: {
        title: 'Jane Smith',
        description: 'Singer',
        url: 'https://example.com/artists/artist-2',
        type: 'profile',
      },
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'MusicGroup',
        name: 'Jane Smith',
        url: 'https://example.com/artists/artist-2',
      },
      profile: {
        id: 'artist-2',
        username: 'janesmith',
        name: 'Jane Smith',
      },
    };

    const mockServiceInstance = { getArtistMetadata: jest.fn().mockResolvedValue(mockMetadata) };
    (ArtistMetadataService as jest.Mock).mockReturnValue(mockServiceInstance);

    const req = mockReq({ params: { artistId: 'artist-2' }, query: {} });
    const { res, status, json } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ success: true, data: mockMetadata });
  });

  it('returns HTML fragment when format=html query parameter is specified', async () => {
    const htmlFragment =
      '<meta property="og:title" content="John Doe" /><meta property="og:description" content="Music Artist" />';

    const mockServiceInstance = {
      getArtistMetadataHtml: jest.fn().mockResolvedValue(htmlFragment),
    };
    (ArtistMetadataService as jest.Mock).mockReturnValue(mockServiceInstance);

    const req = mockReq({ params: { id: 'artist-1' }, query: { format: 'html' } });
    const { res, status, setHeader, send } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(setHeader).toHaveBeenCalledWith('Content-Type', 'text/html');
    expect(status).toHaveBeenCalledWith(200);
    expect(send).toHaveBeenCalledWith(htmlFragment);
  });

  it('returns 404 when artist is not found with custom error message', async () => {
    const mockServiceInstance = {
      getArtistMetadata: jest.fn().mockRejectedValue(new Error('Artist not found')),
    };
    (ArtistMetadataService as jest.Mock).mockReturnValue(mockServiceInstance);

    const req = mockReq({ params: { id: 'nonexistent' }, query: {} });
    const { res, status, json } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith({ success: false, message: 'Artist not found' });
  });

  it('calls handleError for unexpected errors', async () => {
    const error = new Error('Database connection failed');

    const mockServiceInstance = {
      getArtistMetadata: jest.fn().mockRejectedValue(error),
    };
    (ArtistMetadataService as jest.Mock).mockReturnValue(mockServiceInstance);

    const req = mockReq({ params: { id: 'artist-1' }, query: {} });
    const { res } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(handleError).toHaveBeenCalledWith(res, error);
  });

  it('prioritizes params.id over params.artistId when both are present', async () => {
    const mockMetadata = {
      openGraph: { title: 'Artist', url: 'https://example.com' },
      jsonLd: { '@context': 'https://schema.org', '@type': 'MusicGroup' },
      profile: { id: 'artist-1' },
    };

    const mockServiceInstance = { getArtistMetadata: jest.fn().mockResolvedValue(mockMetadata) };
    (ArtistMetadataService as jest.Mock).mockReturnValue(mockServiceInstance);

    const req = mockReq({ params: { id: 'artist-1', artistId: 'artist-2' }, query: {} });
    const { res } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(mockServiceInstance.getArtistMetadata).toHaveBeenCalledWith('artist-1');
  });

  it('validates that format parameter only accepts html value', async () => {
    const mockMetadata = {
      openGraph: { title: 'Artist' },
      jsonLd: { '@context': 'https://schema.org' },
      profile: { id: 'artist-1' },
    };

    const mockServiceInstance = { getArtistMetadata: jest.fn().mockResolvedValue(mockMetadata) };
    (ArtistMetadataService as jest.Mock).mockReturnValue(mockServiceInstance);

    const req = mockReq({ params: { id: 'artist-1' }, query: { format: 'json' } });
    const { res, status, json } = mockRes();

    await ArtistMetadataController.getMetadata(req, res);

    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ success: true, data: mockMetadata });
  });
});
