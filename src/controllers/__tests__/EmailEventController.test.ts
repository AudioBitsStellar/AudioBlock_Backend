// SPDX-License-Identifier: MIT
import type { NextFunction, Request, Response } from 'express';
import { EmailEventController } from '../EmailEventController';

type MockEmailEventService = {
  recordEvent?: jest.Mock;
  handleWebhook?: jest.Mock;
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

describe('EmailEventController', () => {
  let service: MockEmailEventService;
  let controller: EmailEventController;
  let next: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    service = {
      recordEvent: jest.fn(),
      handleWebhook: jest.fn(),
    };
    controller = new EmailEventController(service as never);
  });

  describe('handleWebhook / recordEvent', () => {
    it('returns 200 or 202 and normalized acknowledgment on happy path', async () => {
      const result = { accepted: true, eventId: 'evt_1', type: 'delivered' };
      service.recordEvent?.mockResolvedValueOnce(result);

      const req = createMockRequest({
        body: { id: 'evt_1', type: 'delivered', recipient: 'creator@audioblock.io' },
      });
      const res = createMockResponse();

      await controller.handleEvent(req, res, next as NextFunction);

      expect(service.recordEvent).toHaveBeenCalledTimes(1);
      expect([200, 202]).toContain(res.statusCode);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'evt_1' }));
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 400 when required event payload fields are missing', async () => {
      const req = createMockRequest({ body: {} });
      const res = createMockResponse();

      await controller.handleEvent(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.recordEvent).not.toHaveBeenCalled();
    });

    it('maps 409/422 domain errors from the service to their HTTP status', async () => {
      const invalidErr = Object.assign(new Error('Unsupported email event type'), {
        statusCode: 422,
        code: 'UNSUPPORTED_EVENT',
      });
      service.recordEvent?.mockRejectedValueOnce(invalidErr);

      const req = createMockRequest({
        body: { id: 'evt_2', type: 'unknown_event' },
      });
      const res = createMockResponse();

      await controller.handleEvent(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('rejects non-object or null request bodies with 400', async () => {
      const req = createMockRequest({ body: null });
      const res = createMockResponse();

      await controller.handleEvent(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.recordEvent).not.toHaveBeenCalled();
    });

    it('maps unexpected non-Error rejections to 500 without leaking internals', async () => {
      service.recordEvent?.mockRejectedValueOnce('webhook-queue-timeout');

      const req = createMockRequest({
        body: { id: 'evt_3', type: 'bounced' },
      });
      const res = createMockResponse();

      await controller.handleEvent(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });
  });
});
