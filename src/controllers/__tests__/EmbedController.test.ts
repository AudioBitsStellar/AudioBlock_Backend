// SPDX-License-Identifier: MIT
import type { NextFunction, Request, Response } from 'express';
import { EmbedController } from '../EmbedController';

type MockEmbedService = {
  getEmbedConfig?: jest.Mock;
  createEmbed?: jest.Mock;
  renderOEmbed?: jest.Mock;
};

function createMockResponse() {
  const res: {
    status: jest.Mock;
    json: jest.Mock;
    statusCode?: number;
    body?: unknown;
  } = {
    status: jest.fn(),
    json: jest.fn(),
  };

  res.status.mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });

  res.json.mockImplementation((payload: unknown) => {
    res.body = payload;
    return res;
  });

  return res as unknown as Response & { statusCode?: number; body?: unknown };
}

function createMockRequest(overrides: Partial<Request> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    headers: {},
    ...overrides,
  } as Request;
}

describe('EmbedController', () => {
  let service: MockEmbedService;
  let controller: EmbedController;
  let next: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    service = {
      getEmbedConfig: jest.fn(),
      createEmbed: jest.fn(),
      renderOEmbed: jest.fn(),
    };
    controller = new EmbedController(service as never);
  });

  describe('getEmbed / oEmbed resolution', () => {
    it('returns 200 and normalized embed metadata on happy path', async () => {
      const payload = {
        type: 'rich',
        version: '1.0',
        trackId: 'trk_42',
        html: '<iframe src="https://audioblock.io/embed/trk_42"></iframe>',
      };
      service.getEmbedConfig?.mockResolvedValueOnce(payload);

      const req = createMockRequest({
        params: { trackId: 'trk_42' },
        query: { theme: 'dark' },
      });
      const res = createMockResponse();

      await controller.getEmbed(req, res, next as NextFunction);

      expect(service.getEmbedConfig).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          trackId: 'trk_42',
          html: expect.stringContaining('iframe'),
        }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 400 on missing or invalid trackId without invoking service', async () => {
      const req = createMockRequest({ params: { trackId: '' } });
      const res = createMockResponse();

      await controller.getEmbed(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.getEmbedConfig).not.toHaveBeenCalled();
    });

    it('maps 404 NotFound service errors to HTTP 404', async () => {
      const notFoundErr = Object.assign(new Error('Track not embeddable'), {
        statusCode: 404,
        code: 'NOT_FOUND',
      });
      service.getEmbedConfig?.mockRejectedValueOnce(notFoundErr);

      const req = createMockRequest({ params: { trackId: 'missing_track' } });
      const res = createMockResponse();

      await controller.getEmbed(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('rejects whitespace-only trackId params with 400', async () => {
      const req = createMockRequest({ params: { trackId: '   ' } });
      const res = createMockResponse();

      await controller.getEmbed(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.getEmbedConfig).not.toHaveBeenCalled();
    });

    it('maps unexpected non-Error rejections to 500 without leaking internals', async () => {
      service.getEmbedConfig?.mockRejectedValueOnce('embed-render-timeout');

      const req = createMockRequest({ params: { trackId: 'trk_42' } });
      const res = createMockResponse();

      await controller.getEmbed(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });
  });
});
