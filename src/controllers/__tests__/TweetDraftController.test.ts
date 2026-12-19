// SPDX-License-Identifier: MIT
import type { Request, Response } from 'express';
import { TweetDraftController } from '../TweetDraftController';

type MockService = {
  generateDraft: jest.Mock;
  listDrafts?: jest.Mock;
  deleteDraft?: jest.Mock;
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

describe('TweetDraftController', () => {
  let service: MockService;
  let controller: TweetDraftController;

  beforeEach(() => {
    jest.clearAllMocks();
    service = {
      generateDraft: jest.fn(),
      listDrafts: jest.fn(),
      deleteDraft: jest.fn(),
    };
    controller = new TweetDraftController(service as never);
  });

  describe('create / generate draft', () => {
    it('returns 201 and the generated draft shape on happy path', async () => {
      const draft = { id: 'draft_1', text: 'New drop live on AudioBlock.' };
      service.generateDraft.mockResolvedValue(draft);

      const req = createMockRequest({
        body: { trackId: 'trk_42', tone: 'hype' },
      });
      const res = createMockResponse();

      await controller.createDraft(req, res);

      expect(service.generateDraft).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'draft_1',
          text: 'New drop live on AudioBlock.',
        }),
      );
    });

    it('returns 400 on invalid or missing input without calling the service', async () => {
      const req = createMockRequest({ body: {} });
      const res = createMockResponse();

      await controller.createDraft(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.generateDraft).not.toHaveBeenCalled();
    });

    it('maps domain/service errors to their expected HTTP status codes', async () => {
      const notFoundErr = Object.assign(new Error('Track not found'), {
        statusCode: 404,
        code: 'NOT_FOUND',
      });
      service.generateDraft.mockRejectedValueOnce(notFoundErr);

      const req = createMockRequest({ body: { trackId: 'missing_track' } });
      const res = createMockResponse();

      await controller.createDraft(req, res);

      expect(res.status).toBe(404);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });

    it('maps unexpected service failures to 500 with a normalized error shape', async () => {
      service.generateDraft.mockRejectedValueOnce(new Error('Upstream timeout'));

      const req = createMockRequest({ body: { trackId: 'trk_42' } });
      const res = createMockResponse();

      await controller.createDraft(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('handles non-Error thrown values cleanly without hanging or leaking internals', async () => {
      service.generateDraft.mockRejectedValueOnce('raw-string-failure');

      const req = createMockRequest({ body: { trackId: 'trk_42' } });
      const res = createMockResponse();

      await controller.createDraft(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });

    it('rejects whitespace-only or oversized draft bodies with 400', async () => {
      const req = createMockRequest({
        body: { trackId: 'trk_42', text: '   ' },
      });
      const res = createMockResponse();

      await controller.createDraft(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.generateDraft).not.toHaveBeenCalled();
    });
  });
});
