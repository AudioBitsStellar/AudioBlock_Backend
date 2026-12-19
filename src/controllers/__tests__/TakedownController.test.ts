// SPDX-License-Identifier: MIT
import type { NextFunction, Request, Response } from 'express';
import { TakedownController } from '../TakedownController';

type MockTakedownService = {
  createTakedown: jest.Mock;
  getTakedown: jest.Mock;
  resolveTakedown?: jest.Mock;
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

describe('TakedownController', () => {
  let service: MockTakedownService;
  let controller: TakedownController;
  let next: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    service = {
      createTakedown: jest.fn(),
      getTakedown: jest.fn(),
      resolveTakedown: jest.fn(),
    };
    controller = new TakedownController(service as never);
  });

  describe('create / submit takedown', () => {
    it('returns 201 and normalized record on happy path', async () => {
      const record = {
        id: 'td_1',
        trackId: 'trk_99',
        status: 'pending_review',
      };
      service.createTakedown.mockResolvedValue(record);

      const req = createMockRequest({
        body: { trackId: 'trk_99', reason: 'dmca_claim' },
      });
      const res = createMockResponse();

      await controller.createTakedown(req, res, next as NextFunction);

      expect(service.createTakedown).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'td_1',
          trackId: 'trk_99',
          status: 'pending_review',
        }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 400 on missing or invalid takedown payload without invoking service', async () => {
      const req = createMockRequest({ body: {} });
      const res = createMockResponse();

      await controller.createTakedown(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.createTakedown).not.toHaveBeenCalled();
    });

    it('maps domain 409 conflict errors when a duplicate takedown exists', async () => {
      const conflictErr = Object.assign(new Error('Active takedown already exists'), {
        statusCode: 409,
        code: 'CONFLICT',
      });
      service.createTakedown.mockRejectedValueOnce(conflictErr);

      const req = createMockRequest({
        body: { trackId: 'trk_99', reason: 'dmca_claim' },
      });
      const res = createMockResponse();

      await controller.createTakedown(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('get takedown by id', () => {
    it('returns 200 when takedown exists', async () => {
      const record = { id: 'td_42', status: 'resolved' };
      service.getTakedown.mockResolvedValueOnce(record);

      const req = createMockRequest({ params: { id: 'td_42' } });
      const res = createMockResponse();

      await controller.getTakedown(req, res, next as NextFunction);

      expect(service.getTakedown).toHaveBeenCalledWith('td_42');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'td_42' }));
    });

    it('maps 404 NotFound errors from the service', async () => {
      const notFoundErr = Object.assign(new Error('Takedown not found'), {
        statusCode: 404,
        code: 'NOT_FOUND',
      });
      service.getTakedown.mockRejectedValueOnce(notFoundErr);

      const req = createMockRequest({ params: { id: 'missing_id' } });
      const res = createMockResponse();

      await controller.getTakedown(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('maps unexpected non-Error rejections to 500 without leaking internals', async () => {
      service.createTakedown.mockRejectedValueOnce({ unexpected: true });

      const req = createMockRequest({
        body: { trackId: 'trk_99', reason: 'copyright' },
      });
      const res = createMockResponse();

      await controller.createTakedown(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });

    it('rejects malformed or whitespace-only takedown ids with 400', async () => {
      const req = createMockRequest({ params: { id: '   ' } });
      const res = createMockResponse();

      await controller.getTakedown(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.getTakedown).not.toHaveBeenCalled();
    });
  });
});
