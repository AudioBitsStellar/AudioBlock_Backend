// SPDX-License-Identifier: MIT
import type { NextFunction, Request, Response } from 'express';
import { SubscriptionTierConfigController } from '../SubscriptionTierConfigController';

type MockSubscriptionTierConfigService = {
  getConfig: jest.Mock;
  upsertConfig: jest.Mock;
  listTiers?: jest.Mock;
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

describe('SubscriptionTierConfigController', () => {
  let service: MockSubscriptionTierConfigService;
  let controller: SubscriptionTierConfigController;
  let next: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    service = {
      getConfig: jest.fn(),
      upsertConfig: jest.fn(),
      listTiers: jest.fn(),
    };
    controller = new SubscriptionTierConfigController(service as never);
  });

  describe('getConfig', () => {
    it('returns 200 and normalized tier configuration on happy path', async () => {
      const config = {
        creatorId: 'cr_42',
        tiers: [{ id: 'supporter', priceXlm: '10', perks: ['lossless'] }],
      };
      service.getConfig.mockResolvedValueOnce(config);

      const req = createMockRequest({ params: { creatorId: 'cr_42' } });
      const res = createMockResponse();

      await controller.getConfig(req, res, next as NextFunction);

      expect(service.getConfig).toHaveBeenCalledWith('cr_42');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          creatorId: 'cr_42',
          tiers: expect.any(Array),
        }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 400 when creatorId is missing without invoking service', async () => {
      const req = createMockRequest({ params: { creatorId: '' } });
      const res = createMockResponse();

      await controller.getConfig(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.getConfig).not.toHaveBeenCalled();
    });

    it('maps 404 NotFound service errors to HTTP 404', async () => {
      const notFoundErr = Object.assign(new Error('Tier config not found'), {
        statusCode: 404,
        code: 'NOT_FOUND',
      });
      service.getConfig.mockRejectedValueOnce(notFoundErr);

      const req = createMockRequest({ params: { creatorId: 'missing_creator' } });
      const res = createMockResponse();

      await controller.getConfig(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('upsertConfig', () => {
    it('returns 200 or 201 with saved tier config for valid payloads', async () => {
      const saved = {
        creatorId: 'cr_42',
        tiers: [{ id: 'vip', priceXlm: '25', perks: ['stems'] }],
      };
      service.upsertConfig.mockResolvedValueOnce(saved);

      const req = createMockRequest({
        params: { creatorId: 'cr_42' },
        body: { tiers: saved.tiers },
      });
      const res = createMockResponse();

      await controller.upsertConfig(req, res, next as NextFunction);

      expect(service.upsertConfig).toHaveBeenCalledTimes(1);
      expect([200, 201]).toContain(res.statusCode);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ creatorId: 'cr_42' }));
    });

    it('returns 400 on invalid tier payloads without invoking service', async () => {
      const req = createMockRequest({
        params: { creatorId: 'cr_42' },
        body: { tiers: 'not-an-array' },
      });
      const res = createMockResponse();

      await controller.upsertConfig(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.upsertConfig).not.toHaveBeenCalled();
    });

    it('maps 422/409 domain validation errors from the service', async () => {
      const conflictErr = Object.assign(new Error('Duplicate tier id'), {
        statusCode: 409,
        code: 'DUPLICATE_TIER',
      });
      service.upsertConfig.mockRejectedValueOnce(conflictErr);

      const req = createMockRequest({
        params: { creatorId: 'cr_42' },
        body: { tiers: [{ id: 'vip', priceXlm: '25' }] },
      });
      const res = createMockResponse();

      await controller.upsertConfig(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('rejects whitespace-only creatorId params with 400', async () => {
      const req = createMockRequest({ params: { creatorId: '   ' } });
      const res = createMockResponse();

      await controller.getConfig(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.getConfig).not.toHaveBeenCalled();
    });

    it('maps unexpected non-Error rejections to 500 without leaking internals', async () => {
      service.upsertConfig.mockRejectedValueOnce('db-pool-exhausted');

      const req = createMockRequest({
        params: { creatorId: 'cr_42' },
        body: { tiers: [{ id: 'basic', priceXlm: '5' }] },
      });
      const res = createMockResponse();

      await controller.upsertConfig(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });
  });
});
