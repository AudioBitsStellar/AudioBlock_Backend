// SPDX-License-Identifier: MIT
import type { NextFunction, Request, Response } from 'express';
import { SupportController } from '../SupportController';

type MockSupportService = {
  createTicket: jest.Mock;
  getTicket?: jest.Mock;
  listTickets?: jest.Mock;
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

describe('SupportController', () => {
  let service: MockSupportService;
  let controller: SupportController;
  let next: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    service = {
      createTicket: jest.fn(),
      getTicket: jest.fn(),
      listTickets: jest.fn(),
    };
    controller = new SupportController(service as never);
  });

  describe('createTicket', () => {
    it('returns 201 and normalized ticket payload on happy path', async () => {
      const ticket = {
        id: 'sup_1',
        subject: 'Playback issue',
        status: 'open',
      };
      service.createTicket.mockResolvedValueOnce(ticket);

      const req = createMockRequest({
        body: {
          email: 'creator@audioblock.io',
          subject: 'Playback issue',
          message: 'Stems fail to load on mobile',
        },
      });
      const res = createMockResponse();

      await controller.createTicket(req, res, next as NextFunction);

      expect(service.createTicket).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sup_1',
          subject: 'Playback issue',
          status: 'open',
        }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 400 when required fields are missing without calling service', async () => {
      const req = createMockRequest({ body: {} });
      const res = createMockResponse();

      await controller.createTicket(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.createTicket).not.toHaveBeenCalled();
    });

    it('maps domain 404/422 service errors to their expected HTTP status', async () => {
      const upstreamErr = Object.assign(new Error('Invalid category'), {
        statusCode: 422,
        code: 'INVALID_CATEGORY',
      });
      service.createTicket.mockRejectedValueOnce(upstreamErr);

      const req = createMockRequest({
        body: {
          email: 'creator@audioblock.io',
          subject: 'Billing',
          message: 'Need invoice',
        },
      });
      const res = createMockResponse();

      await controller.createTicket(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(422);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('getTicket', () => {
    it('returns 200 when ticket exists', async () => {
      const ticket = { id: 'sup_42', status: 'resolved' };
      service.getTicket?.mockResolvedValueOnce(ticket);

      const req = createMockRequest({ params: { ticketId: 'sup_42' } });
      const res = createMockResponse();

      await controller.getTicket(req, res, next as NextFunction);

      expect(service.getTicket).toHaveBeenCalledWith('sup_42');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'sup_42' }));
    });

    it('maps 404 NotFound errors when fetching a missing ticket', async () => {
      const notFoundErr = Object.assign(new Error('Ticket not found'), {
        statusCode: 404,
        code: 'NOT_FOUND',
      });
      service.getTicket?.mockRejectedValueOnce(notFoundErr);

      const req = createMockRequest({ params: { ticketId: 'missing_ticket' } });
      const res = createMockResponse();

      await controller.getTicket(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('rejects whitespace-only ticketId params with 400', async () => {
      const req = createMockRequest({ params: { ticketId: '   ' } });
      const res = createMockResponse();

      await controller.getTicket(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.getTicket).not.toHaveBeenCalled();
    });

    it('maps non-Error thrown values to 500 without leaking internals', async () => {
      service.createTicket.mockRejectedValueOnce('socket-reset');

      const req = createMockRequest({
        body: {
          email: 'creator@audioblock.io',
          subject: 'Upload',
          message: 'Retry',
        },
      });
      const res = createMockResponse();

      await controller.createTicket(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });
  });
});
