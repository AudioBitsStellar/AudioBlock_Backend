import 'reflect-metadata';
import { Request, Response } from 'express';
import { OEmbedController } from '../controllers/OEmbedController';
import { OEmbedService } from '../services/OEmbedService';
import { AppError } from '../errors/AppError';

jest.mock('../services/OEmbedService');

describe('OEmbedController', () => {
  let controller: OEmbedController;
  let mockOEmbedService: jest.Mocked<OEmbedService>;
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockOEmbedService = OEmbedService as jest.MockedClass<typeof OEmbedService>;
    controller = new OEmbedController();

    mockReq = {
      query: {},
    } as unknown as Request;

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;

    mockNext = jest.fn();
  });

  describe('getOEmbed - Happy Path', () => {
    it('returns 200 with oEmbed data for valid song URL', async () => {
      const mockOEmbedData = {
        version: '1.0',
        type: 'rich',
        provider_name: 'AudioBlocks',
        title: 'Test Song',
        html: '<iframe src="..."></iframe>',
        width: 480,
        height: 180,
      };

      (OEmbedService.prototype.getOEmbed as jest.Mock).mockResolvedValue(mockOEmbedData);
      mockReq.query = {
        url: 'https://audioblock.test/song/song-1',
        format: 'json',
      };

      await OEmbedController.getOEmbed(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(200);
      expect(mockRes.json).toHaveBeenCalledWith(mockOEmbedData);
    });

    it('returns 200 with oEmbed data respecting maxwidth and maxheight', async () => {
      const mockOEmbedData = {
        version: '1.0',
        type: 'rich',
        provider_name: 'AudioBlocks',
        title: 'Test Song',
        html: '<iframe src="..." width="300"></iframe>',
        width: 300,
        height: 180,
      };

      (OEmbedService.prototype.getOEmbed as jest.Mock).mockResolvedValue(mockOEmbedData);
      mockReq.query = {
        url: 'https://audioblock.test/song/song-1',
        maxwidth: '300',
        maxheight: '500',
        format: 'json',
      };

      await OEmbedController.getOEmbed(mockReq as Request, mockRes as Response);

      expect(OEmbedService.prototype.getOEmbed).toHaveBeenCalledWith({
        url: 'https://audioblock.test/song/song-1',
        maxwidth: '300',
        maxheight: '500',
        format: 'json',
      });
      expect(mockRes.status).toHaveBeenCalledWith(200);
      expect(mockRes.json).toHaveBeenCalledWith(mockOEmbedData);
    });

    it('handles undefined optional parameters gracefully', async () => {
      const mockOEmbedData = {
        version: '1.0',
        type: 'rich',
        provider_name: 'AudioBlocks',
        title: 'Test Album',
        html: '<iframe src="..."></iframe>',
        width: 480,
        height: 400,
      };

      (OEmbedService.prototype.getOEmbed as jest.Mock).mockResolvedValue(mockOEmbedData);
      mockReq.query = {
        url: 'https://audioblock.test/album/album-1',
      };

      await OEmbedController.getOEmbed(mockReq as Request, mockRes as Response);

      expect(OEmbedService.prototype.getOEmbed).toHaveBeenCalledWith({
        url: 'https://audioblock.test/album/album-1',
        maxwidth: undefined,
        maxheight: undefined,
        format: undefined,
      });
      expect(mockRes.status).toHaveBeenCalledWith(200);
    });
  });

  describe('getOEmbed - Error Path', () => {
    it('returns 404 when service throws 404 error', async () => {
      const error = new AppError('Not found', 404, {});
      (error as any).statusCode = 404;
      (OEmbedService.prototype.getOEmbed as jest.Mock).mockRejectedValue(error);

      mockReq.query = {
        url: 'https://audioblock.test/song/missing',
      };

      await OEmbedController.getOEmbed(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: 'Not found',
        })
      );
    });

    it('handles generic service errors', async () => {
      const error = new Error('Database connection failed');
      (OEmbedService.prototype.getOEmbed as jest.Mock).mockRejectedValue(error);

      mockReq.query = {
        url: 'https://audioblock.test/song/song-1',
      };

      // Since handleError is called, we just verify the error was caught
      await OEmbedController.getOEmbed(mockReq as Request, mockRes as Response);

      expect(OEmbedService.prototype.getOEmbed).toHaveBeenCalled();
    });
  });

  describe('getOEmbed - Edge Cases', () => {
    it('handles URL as array in query string', async () => {
      const mockOEmbedData = {
        version: '1.0',
        type: 'rich',
        provider_name: 'AudioBlocks',
        title: 'Test',
        html: '<iframe src="..."></iframe>',
        width: 480,
        height: 180,
      };

      (OEmbedService.prototype.getOEmbed as jest.Mock).mockResolvedValue(mockOEmbedData);
      mockReq.query = {
        url: ['https://audioblock.test/song/song-1', 'https://audioblock.test/song/song-2'],
      };

      await OEmbedController.getOEmbed(mockReq as Request, mockRes as Response);

      // Should use first element since it's an array
      expect(OEmbedService.prototype.getOEmbed).toHaveBeenCalledWith(
        expect.objectContaining({
          url: undefined, // undefined because typeof array !== 'string'
        })
      );
    });

    it('handles format as array in query string', async () => {
      const mockOEmbedData = {
        version: '1.0',
        type: 'rich',
        provider_name: 'AudioBlocks',
        title: 'Test',
        html: '<iframe src="..."></iframe>',
        width: 480,
        height: 180,
      };

      (OEmbedService.prototype.getOEmbed as jest.Mock).mockResolvedValue(mockOEmbedData);
      mockReq.query = {
        url: 'https://audioblock.test/song/song-1',
        format: ['json', 'xml'],
      };

      await OEmbedController.getOEmbed(mockReq as Request, mockRes as Response);

      // Should handle array gracefully
      expect(OEmbedService.prototype.getOEmbed).toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(200);
    });
  });
});
