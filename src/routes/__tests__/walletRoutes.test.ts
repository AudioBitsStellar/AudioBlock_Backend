import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

// Controller handlers are stubbed so no DB, Dynamic Labs or chain calls happen.
jest.mock('../../controllers/WalletController', () => {
  const ok = (name: string) => (req: Request, res: Response) =>
    res.status(200).json({ handler: name, body: req.body, user: req.user ?? null });
  const createEvmWallet = jest.fn(ok('createEvmWallet'));
  const signMessage = jest.fn(ok('signMessage'));
  const getWalletHistory = jest.fn(ok('getWalletHistory'));
  return {
    WalletController: jest.fn().mockImplementation(() => ({
      createEvmWallet,
      signMessage,
      getWalletHistory,
    })),
    __mocks: { createEvmWallet, signMessage, getWalletHistory },
  };
});

// Stand-in for requireAuth: accepts only `Bearer valid-token`, mirroring the
// real middleware's 401 contract without touching JWT/Privy verification.
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: jest.fn((req: Request, res: Response, next: NextFunction) => {
    if (req.headers.authorization !== 'Bearer valid-token') {
      res
        .status(401)
        .json({ success: false, message: 'Authentication required', type: 'UNAUTHORIZED' });
      return;
    }
    (req as Request & { user?: { id: string } }).user = { id: 'user-1' };
    next();
  }),
}));

import walletRoutes from '../walletRoutes';

const { createEvmWallet, signMessage, getWalletHistory } = jest.requireMock(
  '../../controllers/WalletController',
).__mocks;
const { requireAuth } = jest.requireMock('../../middlewares/authMiddleware');

const app = express();
app.use(express.json());
app.use('/api/wallet', walletRoutes);

const validSignBody = {
  walletAddress: '0xabc0000000000000000000000000000000000001',
  message: 'hello',
  email: 'artist@example.com',
};

describe('walletRoutes', () => {
  const originalFlag = process.env.ENABLE_LEGACY_EVM_AUTH;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.ENABLE_LEGACY_EVM_AUTH;
  });

  afterAll(() => {
    if (originalFlag === undefined) delete process.env.ENABLE_LEGACY_EVM_AUTH;
    else process.env.ENABLE_LEGACY_EVM_AUTH = originalFlag;
  });

  describe('GET /history', () => {
    it('rejects unauthenticated requests with 401 before reaching the controller', async () => {
      const res = await request(app).get('/api/wallet/history');

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(requireAuth).toHaveBeenCalledTimes(1);
      expect(getWalletHistory).not.toHaveBeenCalled();
    });

    it('rejects an invalid bearer token with 401', async () => {
      const res = await request(app)
        .get('/api/wallet/history')
        .set('Authorization', 'Bearer forged');

      expect(res.status).toBe(401);
      expect(getWalletHistory).not.toHaveBeenCalled();
    });

    it('wires an authenticated request to WalletController.getWalletHistory', async () => {
      const res = await request(app)
        .get('/api/wallet/history')
        .set('Authorization', 'Bearer valid-token');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ handler: 'getWalletHistory', user: { id: 'user-1' } });
      expect(getWalletHistory).toHaveBeenCalledTimes(1);
    });

    it('is not exposed as POST', async () => {
      const res = await request(app)
        .post('/api/wallet/history')
        .set('Authorization', 'Bearer valid-token');

      expect(res.status).toBe(404);
      expect(getWalletHistory).not.toHaveBeenCalled();
    });
  });

  describe('POST /evm/create (legacy)', () => {
    it('answers 410 Gone when ENABLE_LEGACY_EVM_AUTH is unset', async () => {
      const res = await request(app).post('/api/wallet/evm/create');

      expect(res.status).toBe(410);
      expect(res.body).toMatchObject({ success: false, type: 'GONE' });
      expect(createEvmWallet).not.toHaveBeenCalled();
    });

    it('answers 410 Gone when ENABLE_LEGACY_EVM_AUTH=false', async () => {
      process.env.ENABLE_LEGACY_EVM_AUTH = 'false';

      const res = await request(app).post('/api/wallet/evm/create');

      expect(res.status).toBe(410);
      expect(createEvmWallet).not.toHaveBeenCalled();
    });

    it('wires to WalletController.createEvmWallet when the legacy flag is on', async () => {
      process.env.ENABLE_LEGACY_EVM_AUTH = 'true';

      const res = await request(app).post('/api/wallet/evm/create').send({});

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('createEvmWallet');
      expect(createEvmWallet).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST /evm/signMessage (legacy)', () => {
    it('answers 410 Gone before validation when the legacy flag is off', async () => {
      const res = await request(app).post('/api/wallet/evm/signMessage').send({});

      expect(res.status).toBe(410);
      expect(signMessage).not.toHaveBeenCalled();
    });

    describe('with ENABLE_LEGACY_EVM_AUTH=true', () => {
      beforeEach(() => {
        process.env.ENABLE_LEGACY_EVM_AUTH = 'true';
      });

      it('wires a valid body to WalletController.signMessage', async () => {
        const res = await request(app).post('/api/wallet/evm/signMessage').send(validSignBody);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ handler: 'signMessage', body: validSignBody });
        expect(signMessage).toHaveBeenCalledTimes(1);
      });

      it('rejects an empty body with 400 and field-level details', async () => {
        const res = await request(app).post('/api/wallet/evm/signMessage').send({});

        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        const fields = (res.body.details as Array<{ field: string }>).map((d) => d.field);
        expect(fields).toEqual(expect.arrayContaining(['walletAddress', 'message', 'email']));
        expect(signMessage).not.toHaveBeenCalled();
      });

      it('rejects a malformed email', async () => {
        const res = await request(app)
          .post('/api/wallet/evm/signMessage')
          .send({ ...validSignBody, email: 'not-an-email' });

        expect(res.status).toBe(400);
        expect(res.body.details).toEqual(
          expect.arrayContaining([expect.objectContaining({ field: 'email' })]),
        );
        expect(signMessage).not.toHaveBeenCalled();
      });

      it('rejects non-string field types', async () => {
        const res = await request(app)
          .post('/api/wallet/evm/signMessage')
          .send({ ...validSignBody, message: 12345 });

        expect(res.status).toBe(400);
        expect(signMessage).not.toHaveBeenCalled();
      });

      it('rejects blank required strings', async () => {
        const res = await request(app)
          .post('/api/wallet/evm/signMessage')
          .send({ ...validSignBody, walletAddress: '' });

        expect(res.status).toBe(400);
        expect(signMessage).not.toHaveBeenCalled();
      });
    });
  });
});
