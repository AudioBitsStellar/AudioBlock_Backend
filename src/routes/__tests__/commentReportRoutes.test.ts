import 'reflect-metadata';
import express from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../config/data-source', () => {
  const repo = {
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    find: jest.fn(),
    create: jest.fn((data: any) => ({ id: 'report-1', ...data })),
    save: jest.fn(async (r: any) => r),
  };
  return {
    AppDataSource: { getRepository: jest.fn(() => repo) },
    __mocks: { repo },
  };
});

// Header-driven stand-in for the real guard: `x-test-user` authenticates the
// request. Mirrors the real middleware's 401 for a missing session.
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: jest.fn((req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) {
      return res
        .status(401)
        .json({ success: false, type: 'UNAUTHORIZED', message: 'Unauthorized' });
    }
    req.user = { id, role: 'listener' };
    next();
  }),
}));

import commentReportRoutes from '../commentReportRoutes';

const { repo } = jest.requireMock('../../config/data-source').__mocks;

const app = express();
app.use(express.json());
app.use('/api/comment-reports', commentReportRoutes);

const asUser = { 'x-test-user': 'user-1' };

const ROUTES = [
  ['post', '/api/comment-reports/flag'],
  ['get', '/api/comment-reports/queue'],
  ['post', '/api/comment-reports/report-1/resolve'],
] as const;

describe('commentReportRoutes (#1118)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    repo.findOne.mockResolvedValue(null);
    repo.find.mockResolvedValue([]);
    repo.findOneBy.mockResolvedValue(null);
  });

  describe('auth guard', () => {
    it.each(ROUTES)('%s %s rejects unauthenticated requests with 401', async (method, url) => {
      const res = await request(app)[method](url).send({ commentId: 'c-1' });

      expect(res.status).toBe(401);
      expect(res.body.type).toBe('UNAUTHORIZED');
      expect(repo.save).not.toHaveBeenCalled();
      expect(repo.find).not.toHaveBeenCalled();
    });
  });

  describe('POST /flag', () => {
    it('creates a report owned by the authenticated user', async () => {
      const res = await request(app)
        .post('/api/comment-reports/flag')
        .set(asUser)
        .send({ commentId: 'c-1', reason: 'spam', description: 'bot' });

      expect(res.status).toBe(201);
      expect(repo.create).toHaveBeenCalledWith({
        commentId: 'c-1',
        reporterId: 'user-1',
        reason: 'spam',
        description: 'bot',
      });
      expect(repo.save).toHaveBeenCalledTimes(1);
    });

    it('defaults reason to "other" when omitted', async () => {
      const res = await request(app)
        .post('/api/comment-reports/flag')
        .set(asUser)
        .send({ commentId: 'c-1' });

      expect(res.status).toBe(201);
      expect(res.body.report.reason).toBe('other');
      expect(res.body.report.description).toBeNull();
    });

    it('rejects a body without commentId with 400', async () => {
      const res = await request(app).post('/api/comment-reports/flag').set(asUser).send({});

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(repo.findOne).not.toHaveBeenCalled();
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('rejects a duplicate flag from the same user with 409', async () => {
      repo.findOne.mockResolvedValue({ id: 'existing' });

      const res = await request(app)
        .post('/api/comment-reports/flag')
        .set(asUser)
        .send({ commentId: 'c-1' });

      expect(res.status).toBe(409);
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { commentId: 'c-1', reporterId: 'user-1' },
      });
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('GET /queue', () => {
    it('returns pending reports with a count', async () => {
      repo.find.mockResolvedValue([{ id: 'r-1' }, { id: 'r-2' }]);

      const res = await request(app).get('/api/comment-reports/queue').set(asUser);

      expect(res.status).toBe(200);
      expect(res.body.count).toBe(2);
      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: 'pending' } }),
      );
    });

    it('answers 500 when the repository fails', async () => {
      repo.find.mockRejectedValue({ code: 'ECONNREFUSED' });

      const res = await request(app).get('/api/comment-reports/queue').set(asUser);

      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });
  });

  describe('POST /:id/resolve', () => {
    it('resolves a report and records the moderator', async () => {
      repo.findOneBy.mockResolvedValue({ id: 'report-1', status: 'pending' });

      const res = await request(app)
        .post('/api/comment-reports/report-1/resolve')
        .set(asUser)
        .send({ action: 'removed', note: 'abusive' });

      expect(res.status).toBe(200);
      expect(repo.findOneBy).toHaveBeenCalledWith({ id: 'report-1' });
      expect(res.body.report).toMatchObject({
        status: 'resolved',
        actionTaken: 'removed',
        resolvedBy: 'user-1',
        resolutionNote: 'abusive',
      });
    });

    it('returns 404 for an unknown report id', async () => {
      const res = await request(app)
        .post('/api/comment-reports/missing/resolve')
        .set(asUser)
        .send({});

      expect(res.status).toBe(404);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });
});
