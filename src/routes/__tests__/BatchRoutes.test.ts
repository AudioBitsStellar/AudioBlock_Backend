// SPDX-License-Identifier: MIT
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';

const mockCreateBatch = jest.fn((req: Request, res: Response) => {
  res.status(201).json({ ok: true, batchId: 'batch_1', items: req.body?.items ?? [] });
});

const mockGetBatchStatus = jest.fn((req: Request, res: Response) => {
  res.status(200).json({ ok: true, batchId: req.params.batchId, status: 'processing' });
});

let authMode: 'allow' | 'unauthenticated' | 'forbidden' = 'allow';
let failValidation = false;

const mockController = {
  createBatch: (req: Request, res: Response, _next: NextFunction) =>
    mockCreateBatch(req, res),
  getBatchStatus: (req: Request, res: Response, _next: NextFunction) =>
    mockGetBatchStatus(req, res),
};

const mockRequireAuth = jest.fn((req: Request, res: Response, next: NextFunction) => {
  if (authMode === 'unauthenticated') {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (authMode === 'forbidden') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  (req as Request & { user?: { id: string; role: string } }).user = {
    id: 'user_1',
    role: 'creator',
  };
  return next();
});

const mockValidateBatch = jest.fn((req: Request, res: Response, next: NextFunction) => {
  if (
    failValidation ||
    (req.params?.batchId && !/^[a-zA-Z0-9_-]+$/.test(req.params.batchId))
  ) {
    return res.status(400).json({ error: 'Validation failed' });
  }
  return next();
});

import { createBatchRoutes } from '../BatchRoutes';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/batches',
    createBatchRoutes({
      controller: mockController,
      requireAuth: mockRequireAuth,
      validateBatch: mockValidateBatch,
    } as never),
  );
  return app;
}

describe('createBatchRoutes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    authMode = 'allow';
    failValidation = false;
  });

  describe('auth guards', () => {
    it('rejects unauthenticated POST requests with 401 and skips controller', async () => {
      authMode = 'unauthenticated';
      const app = createApp();

      const res = await request(app)
        .post('/api/batches')
        .send({ items: [{ trackId: 'trk_1' }] });

      expect(res.status).toBe(401);
      expect(mockCreateBatch).not.toHaveBeenCalled();
    });

    it('rejects unauthorized GET requests with 403 and skips controller', async () => {
      authMode = 'forbidden';
      const app = createApp();

      const res = await request(app).get('/api/batches/batch_1');

      expect(res.status).toBe(403);
      expect(mockGetBatchStatus).not.toHaveBeenCalled();
    });
  });

  describe('request validation', () => {
    it('rejects invalid batch request bodies with 400 and skips controller', async () => {
      failValidation = true;
      const app = createApp();

      const res = await request(app).post('/api/batches').send({});

      expect(res.status).toBe(400);
      expect(mockCreateBatch).not.toHaveBeenCalled();
    });

    it('rejects malformed batchId path params with 400 and skips controller', async () => {
      const app = createApp();

      const res = await request(app).get('/api/batches/batch..invalid');

      expect(res.status).toBe(400);
      expect(mockGetBatchStatus).not.toHaveBeenCalled();
    });
  });

  describe('happy path & controller wiring', () => {
    it('wires POST / to controller.createBatch for valid payloads', async () => {
      const app = createApp();
      const payload = { items: [{ trackId: 'trk_1' }, { trackId: 'trk_2' }] };

      const res = await request(app).post('/api/batches').send(payload);

      expect(res.status).toBe(201);
      expect(mockCreateBatch).toHaveBeenCalledTimes(1);
      expect(mockCreateBatch.mock.calls[0][0].body).toEqual(payload);
    });

    it('wires GET /:batchId to controller.getBatchStatus', async () => {
      const app = createApp();

      const res = await request(app).get('/api/batches/batch_42');

      expect(res.status).toBe(200);
      expect(mockGetBatchStatus).toHaveBeenCalledTimes(1);
      expect(mockGetBatchStatus.mock.calls[0][0].params.batchId).toBe('batch_42');
    });
  });

  describe('edge cases', () => {
    it('rejects malformed JSON bodies without invoking the controller', async () => {
      const app = createApp();

      const res = await request(app)
        .post('/api/batches')
        .set('Content-Type', 'application/json')
        .send('{not-valid-json');

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(mockCreateBatch).not.toHaveBeenCalled();
    });
  });
});
