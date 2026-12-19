import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../utils/errorLogger', () => ({ logRequestError: jest.fn() }));

// Controller handlers are stubbed so no DB calls happen.
jest.mock('../../controllers/SaveController', () => {
  const mocks: Record<string, jest.Mock> = {};
  for (const name of ['saveSong', 'unsaveSong', 'getSaveStatus']) {
    mocks[name] = jest.fn((req: Request, res: Response) =>
      res.status(200).json({ handler: name, params: req.params, body: req.body }),
    );
  }
  return { SaveController: jest.fn().mockImplementation(() => mocks), __mocks: mocks };
});

jest.mock('../../controllers/CommentController', () => {
  const mocks: Record<string, jest.Mock> = {};
  for (const name of ['getSongComments', 'createComment']) {
    mocks[name] = jest.fn((req: Request, res: Response) =>
      res.status(200).json({ handler: name, params: req.params, body: req.body }),
    );
  }
  return { CommentController: jest.fn().mockImplementation(() => mocks), __mocks: mocks };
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

// Pass-through limiter so no Redis is touched; the 429 case swaps its behaviour.
jest.mock('../../middlewares/rateLimiter', () => ({
  commentRateLimiter: jest.fn((_req: Request, _res: Response, next: NextFunction) => next()),
}));

import songEngagementRoutes from '../songEngagementRoutes';

const saves = jest.requireMock('../../controllers/SaveController').__mocks;
const comments = jest.requireMock('../../controllers/CommentController').__mocks;
const { commentRateLimiter } = jest.requireMock('../../middlewares/rateLimiter');

const app = express();
app.use(express.json());
app.use('/api/songs', songEngagementRoutes);

const AUTH = 'Bearer valid-token';
const SONG = '/api/songs/song-1';
const PARENT_UUID = '3f2b8c4e-5d6a-4b7c-8d9e-0a1b2c3d4e5f';

describe('songEngagementRoutes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    commentRateLimiter.mockImplementation((_req: Request, _res: Response, next: NextFunction) =>
      next(),
    );
  });

  describe('save routes require authentication', () => {
    it.each([
      ['post', 'saveSong'],
      ['delete', 'unsaveSong'],
      ['get', 'getSaveStatus'],
    ] as const)('%s /:id/save returns 401 without a token', async (method, handler) => {
      const res = await request(app)[method](`${SONG}/save`);

      expect(res.status).toBe(401);
      expect(saves[handler]).not.toHaveBeenCalled();
    });

    it.each([
      ['post', 'saveSong'],
      ['delete', 'unsaveSong'],
      ['get', 'getSaveStatus'],
    ] as const)('%s /:id/save wires to %s when authenticated', async (method, handler) => {
      const res = await request(app)[method](`${SONG}/save`).set('Authorization', AUTH);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(handler);
      expect(res.body.params).toEqual({ id: 'song-1' });
    });
  });

  describe('POST /:id/save validation', () => {
    it('accepts an empty body (collection is optional)', async () => {
      const res = await request(app).post(`${SONG}/save`).set('Authorization', AUTH).send({});

      expect(res.status).toBe(200);
      expect(saves.saveSong).toHaveBeenCalledTimes(1);
    });

    it('accepts a valid collection name', async () => {
      const res = await request(app)
        .post(`${SONG}/save`)
        .set('Authorization', AUTH)
        .send({ collection: 'Workout' });

      expect(res.status).toBe(200);
      expect(res.body.body.collection).toBe('Workout');
    });

    it('rejects an empty collection string with 400', async () => {
      const res = await request(app)
        .post(`${SONG}/save`)
        .set('Authorization', AUTH)
        .send({ collection: '' });

      expect(res.status).toBe(400);
      expect(saves.saveSong).not.toHaveBeenCalled();
    });

    it('rejects a non-string collection with 400', async () => {
      const res = await request(app)
        .post(`${SONG}/save`)
        .set('Authorization', AUTH)
        .send({ collection: 42 });

      expect(res.status).toBe(400);
      expect(saves.saveSong).not.toHaveBeenCalled();
    });

    it('rejects an over-long collection name with 400', async () => {
      const res = await request(app)
        .post(`${SONG}/save`)
        .set('Authorization', AUTH)
        .send({ collection: 'x'.repeat(1000) });

      expect(res.status).toBe(400);
      expect(saves.saveSong).not.toHaveBeenCalled();
    });
  });

  describe('GET /:id/comments', () => {
    it('is public and wires to getSongComments', async () => {
      const res = await request(app).get(`${SONG}/comments`);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('getSongComments');
      expect(res.body.params).toEqual({ id: 'song-1' });
    });
  });

  describe('POST /:id/comments', () => {
    it('returns 401 without a token, before the limiter or controller run', async () => {
      const res = await request(app).post(`${SONG}/comments`).send({ text: 'hi' });

      expect(res.status).toBe(401);
      expect(commentRateLimiter).not.toHaveBeenCalled();
      expect(comments.createComment).not.toHaveBeenCalled();
    });

    it('wires to createComment through the rate limiter for a valid body', async () => {
      const res = await request(app)
        .post(`${SONG}/comments`)
        .set('Authorization', AUTH)
        .send({ text: 'great track' });

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe('createComment');
      expect(commentRateLimiter).toHaveBeenCalledTimes(1);
    });

    it('accepts a reply with a valid UUID parentId', async () => {
      const res = await request(app)
        .post(`${SONG}/comments`)
        .set('Authorization', AUTH)
        .send({ text: 'agreed', parentId: PARENT_UUID });

      expect(res.status).toBe(200);
      expect(res.body.body.parentId).toBe(PARENT_UUID);
    });

    it('returns 429 and skips the controller when the limiter blocks', async () => {
      commentRateLimiter.mockImplementation((_req: Request, res: Response) => {
        res.status(429).json({ success: false, type: 'RATE_LIMIT' });
      });

      const res = await request(app)
        .post(`${SONG}/comments`)
        .set('Authorization', AUTH)
        .send({ text: 'spam' });

      expect(res.status).toBe(429);
      expect(comments.createComment).not.toHaveBeenCalled();
    });

    it.each([
      ['missing text', {}],
      ['empty text', { text: '' }],
      ['non-string text', { text: 123 }],
      ['non-UUID parentId', { text: 'hi', parentId: 'not-a-uuid' }],
      ['over-long text', { text: 'x'.repeat(100000) }],
    ])('rejects %s with 400', async (_label, body) => {
      const res = await request(app).post(`${SONG}/comments`).set('Authorization', AUTH).send(body);

      expect(res.status).toBe(400);
      expect(comments.createComment).not.toHaveBeenCalled();
    });
  });
});
