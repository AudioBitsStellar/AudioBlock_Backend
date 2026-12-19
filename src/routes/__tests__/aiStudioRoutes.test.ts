// SPDX-License-Identifier: MIT
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';

const mockGenerateStem = jest.fn((_req: Request, res: Response) => {
  res.status(202).json({ ok: true, jobId: 'job_1' });
});

const mockGetJobStatus = jest.fn((req: Request, res: Response) => {
  res.status(200).json({ ok: true, jobId: req.params.jobId, status: 'completed' });
});

let authMode: 'allow' | 'unauthenticated' | 'forbidden' = 'allow';
let failValidation = false;

jest.mock('../controllers/aiStudioController', () => ({
  generateStem: (req: Request, res: Response, _next: NextFunction) =>
    mockGenerateStem(req, res),
  getJobStatus: (req: Request, res: Response, _next: NextFunction) =>
    mockGetJobStatus(req, res),
}));

jest.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (authMode === 'unauthenticated') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (authMode === 'forbidden') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    req.user = { id: 'user_1', role: 'creator' };
    return next();
  },
}));

jest.mock('../middleware/validate', () => ({
  validateAiStudioRequest: (req: Request, res: Response, next: NextFunction) => {
    if (failValidation || (req.params?.jobId && !/^[a-zA-Z0-9_-]+$/.test(req.params.jobId))) {
      return res.status(400).json({ error: 'Validation failed' });
    }
    return next();
  },
}));

import aiStudioRouter from '../aiStudioRoutes';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ai-studio', aiStudioRouter);
  return app;
}

describe('aiStudioRoutes', () => {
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
        .post('/api/ai-studio/generate')
        .send({ prompt: 'lo-fi synth loop' });

      expect(res.status).toBe(401);
      expect(mockGenerateStem).not.toHaveBeenCalled();
    });

    it('rejects unauthorized GET job status requests with 403 and skips controller', async () => {
      authMode = 'forbidden';
      const app = createApp();

      const res = await request(app).get('/api/ai-studio/jobs/job_1');

      expect(res.status).toBe(403);
      expect(mockGetJobStatus).not.toHaveBeenCalled();
    });
  });

  describe('request validation', () => {
    it('rejects invalid request bodies with 400 and skips controller', async () => {
      failValidation = true;
      const app = createApp();

      const res = await request(app).post('/api/ai-studio/generate').send({});

      expect(res.status).toBe(400);
      expect(mockGenerateStem).not.toHaveBeenCalled();
    });

    it('rejects malformed jobId params with 400 and skips controller', async () => {
      const app = createApp();

      const res = await request(app).get('/api/ai-studio/jobs/job..invalid');

      expect(res.status).toBe(400);
      expect(mockGetJobStatus).not.toHaveBeenCalled();
    });
  });

  describe('happy path & controller wiring', () => {
    it('wires POST /generate to aiStudioController.generateStem', async () => {
      const app = createApp();
      const payload = { prompt: 'ambient pad', durationSec: 15 };

      const res = await request(app).post('/api/ai-studio/generate').send(payload);

      expect(res.status).toBe(202);
      expect(mockGenerateStem).toHaveBeenCalledTimes(1);
      expect(mockGenerateStem.mock.calls[0][0].body).toEqual(payload);
    });

    it('wires GET /jobs/:jobId to aiStudioController.getJobStatus', async () => {
      const app = createApp();

      const res = await request(app).get('/api/ai-studio/jobs/job_42');

      expect(res.status).toBe(200);
      expect(mockGetJobStatus).toHaveBeenCalledTimes(1);
      expect(mockGetJobStatus.mock.calls[0][0].params.jobId).toBe('job_42');
    });
  });

  describe('edge cases', () => {
    it('rejects malformed JSON bodies before reaching the controller', async () => {
      const app = createApp();

      const res = await request(app)
        .post('/api/ai-studio/generate')
        .set('Content-Type', 'application/json')
        .send('{bad-json');

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(mockGenerateStem).not.toHaveBeenCalled();
    });
  });
});
