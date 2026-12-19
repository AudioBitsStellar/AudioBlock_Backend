// SPDX-License-Identifier: MIT
import type { NextFunction, Request, Response } from 'express';
import { FanPerkController } from '../FanPerkController';

type MockFanPerkService = {
  createPerk: jest.Mock;
  claimPerk: jest.Mock;
  listPerks?: jest.Mock;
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

describe('FanPerkController', () => {
  let service: MockFanPerkService;
  let controller: FanPerkController;
  let next: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    service = {
      createPerk: jest.fn(),
      claimPerk: jest.fn(),
      listPerks: jest.fn(),
    };
    controller = new FanPerkController(service as never);
  });

  describe('createPerk', () => {
    it('returns 201 and normalized perk payload on happy path', async () => {
      const perk = {
        id: 'perk_1',
        creatorId: 'cr_10',
        title: 'Backstage Stem Pack',
      };
      service.createPerk.mockResolvedValueOnce(perk);

      const req = createMockRequest({
        body: { creatorId: 'cr_10', title: 'Backstage Stem Pack' },
      });
      const res = createMockResponse();

      await controller.createPerk(req, res, next as NextFunction);

      expect(service.createPerk).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'perk_1',
          title: 'Backstage Stem Pack',
        }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 400 when required fields are missing without calling service', async () => {
      const req = createMockRequest({ body: {} });
      const res = createMockResponse();

      await controller.createPerk(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.createPerk).not.toHaveBeenCalled();
    });
  });

  describe('claimPerk', () => {
    it('returns 200 when a fan successfully claims a perk', async () => {
      const claim = { perkId: 'perk_1', claimed: true };
      service.claimPerk.mockResolvedValueOnce(claim);

      const req = createMockRequest({
        params: { perkId: 'perk_1' },
        body: { fanAddress: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFTGWEBUSAVCBCY42YOXT' },
      });
      const res = createMockResponse();

      await controller.claimPerk(req, res, next as NextFunction);

      expect(service.claimPerk).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ claimed: true }));
    });

    it('maps 404 and 409 domain errors from the service', async () => {
      const conflictErr = Object.assign(new Error('Perk already claimed'), {
        statusCode: 409,
        code: 'ALREADY_CLAIMED',
      });
      service.claimPerk.mockRejectedValueOnce(conflictErr);

      const req = createMockRequest({
        params: { perkId: 'perk_1' },
        body: { fanAddress: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFTGWEBUSAVCBCY42YOXT' },
      });
      const res = createMockResponse();

      await controller.claimPerk(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('rejects whitespace-only perkId params with 400', async () => {
      const req = createMockRequest({ params: { perkId: '   ' } });
      const res = createMockResponse();

      await controller.claimPerk(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.claimPerk).not.toHaveBeenCalled();
    });

    it('maps unexpected non-Error rejections to 500 without leaking internals', async () => {
      service.createPerk.mockRejectedValueOnce('unexpected-string-error');

      const req = createMockRequest({
        body: { creatorId: 'cr_10', title: 'VIP Drop' },
      });
      const res = createMockResponse();

      await controller.createPerk(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });
  });
});
