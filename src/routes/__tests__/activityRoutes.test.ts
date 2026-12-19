// SPDX-License-Identifier: MIT
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';

const mockGetActivity = jest.fn((_req: Request, res: Response) => {
  res.status(200).json({ ok: true, items: [] });
});

const mockCreateActivity = jest.fn((_req: Request, res: Response) => {
  res.status(201).json({ ok: true, id: 'act_1' });
});

let authMode: 'allow' | 'unauthenticated' | 'forbidden' = 'allow';
let failValidation = false;

jest.mock('../controllers/activityController', () => ({
  getActivity: (req: Request, res: Response, next: NextFunction) =>
    mockGetActivity(req, res),
  createActivity: (req: Request, res: Response, next: NextFunction) =>
    mockCreateActivity(req, res),
}));

jest.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (authMode === 'unauthenticated') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (authMode === 'forbidden') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    req.user = { id: 'user_1', role: 'member' };
    return next();
  },
}));

jest.mock('../middleware/validate', () => ({
  validateActivityRequest: (req: Request, res: Response, next: NextFunction) => {
    if (failValidation) {
      return res.status(400).json({ error: 'Validation failed' });
    }
    return next();
  },
}));

import activityRouter from '../activityRoutes';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/activity', activityRouter);
  return app;
}

describe('activityRoutes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    authMode = 'allow';
    failValidation = false;
  });

  describe('auth guards', () => {
    it('rejects unauthenticated GET requests with 401 and skips controller', async () => {
      authMode = 'unauthenticated';
      const app = createApp();

      const res = await request(app).get('/api/activity');

      expect(res.status).toBe(401);
      expect(mockGetActivity).not.toHaveBeenCalled();
    });

    it('rejects unauthorized POST requests with 403 and skips controller', async () => {
      authMode = 'forbidden';
      const app = createApp();

      const res = await request(app).post('/api/activity').send({ action: 'play' });

      expect(res.status).toBe(403);
      expect(mockCreateActivity).not.toHaveBeenCalled();
    });
  });

  describe('request validation', () => {
    it('rejects invalid payloads with 400 and does not invoke controller', async () => {
      failValidation = true;
      const app = createApp();

      const res = await request(app).post('/api/activity').send({});

      expect(res.status).toBe(400);
      expect(mockCreateActivity).not.toHaveBeenCalled();
    });
  });

  describe('happy path & controller wiring', () => {
    it('wires GET / to the activity controller when authenticated', async () => {
      const app = createApp();

      const res = await request(app).get('/api/activity').query({ limit: '20' });

      expect(res.status).toBe(200);
      expect(mockGetActivity).toHaveBeenCalledTimes(1);
    });

    it('wires POST / to the activity controller for valid payloads', async () => {
      const app = createApp();
      const payload = { type: 'track_played', trackId: 'trk_42' };

      const res = await request(app).post('/api/activity').send(payload);

      expect(res.status).toBe(201);
      expect(mockCreateActivity).toHaveBeenCalledTimes(1);
      expect(mockCreateActivity.mock.calls[0][0].body).toEqual(payload);
    });
  });

  describe('edge cases', () => {
    it('handles malformed JSON bodies cleanly without reaching the controller', async () => {
      const app = createApp();

      const res = await request(app)
        .post('/api/activity')
        .set('Content-Type', 'application/json')
        .send('{invalid-json');

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(mockCreateActivity).not.toHaveBeenCalled();
    });
  });
});
