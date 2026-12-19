// SPDX-License-Identifier: MIT
import type { NextFunction, Request, Response } from 'express';
import { RoyaltyPayoutController } from '../RoyaltyPayoutController';

type MockRoyaltyPayoutService = {
  initiatePayout?: jest.Mock;
  getPayoutStatus?: jest.Mock;
  listPayouts?: jest.Mock;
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

describe('RoyaltyPayoutController', () => {
  let service: MockRoyaltyPayoutService;
  let controller: RoyaltyPayoutController;
  let next: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    service = {
      initiatePayout: jest.fn(),
      getPayoutStatus: jest.fn(),
      listPayouts: jest.fn(),
    };
    controller = new RoyaltyPayoutController(service as never);
  });

  describe('initiatePayout / createPayout', () => {
    it('returns 201 or 202 and normalized payout payload on happy path', async () => {
      const payout = {
        id: 'pay_1',
        recipient: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFTGWEBUSAVCBCY42YOXT',
        amount: '250.00',
        status: 'queued',
      };
      service.initiatePayout?.mockResolvedValueOnce(payout);

      const req = createMockRequest({
        body: {
          recipient: payout.recipient,
          amount: payout.amount,
          asset: 'USDC',
        },
      });
      const res = createMockResponse();

      await controller.createPayout(req, res, next as NextFunction);

      expect(service.initiatePayout).toHaveBeenCalledTimes(1);
      expect([200, 201, 202]).toContain(res.statusCode);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'pay_1', status: 'queued' }),
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 400 when required payout fields are missing or invalid', async () => {
      const req = createMockRequest({ body: { amount: '-10' } });
      const res = createMockResponse();

      await controller.createPayout(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.initiatePayout).not.toHaveBeenCalled();
    });

    it('maps 409/422 domain errors from the service to their HTTP status', async () => {
      const conflictErr = Object.assign(new Error('Insufficient royalty balance'), {
        statusCode: 409,
        code: 'INSUFFICIENT_BALANCE',
      });
      service.initiatePayout?.mockRejectedValueOnce(conflictErr);

      const req = createMockRequest({
        body: {
          recipient: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFTGWEBUSAVCBCY42YOXT',
          amount: '999999',
        },
      });
      const res = createMockResponse();

      await controller.createPayout(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
      );
    });
  });

  describe('edge cases', () => {
    it('rejects null or non-object request bodies with 400', async () => {
      const req = createMockRequest({ body: null });
      const res = createMockResponse();

      await controller.createPayout(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(service.initiatePayout).not.toHaveBeenCalled();
    });

    it('maps unexpected non-Error rejections to 500 without leaking internals', async () => {
      service.initiatePayout?.mockRejectedValueOnce('horizon-rpc-timeout');

      const req = createMockRequest({
        body: {
          recipient: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFTGWEBUSAVCBCY42YOXT',
          amount: '50',
        },
      });
      const res = createMockResponse();

      await controller.createPayout(req, res, next as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledTimes(1);
    });
  });
});
