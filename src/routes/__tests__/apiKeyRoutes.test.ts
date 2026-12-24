import 'reflect-metadata';
import express from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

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

jest.mock('../../controllers/ApiKeyController', () => {
  const mocks = {
    createApiKey: jest.fn((req: any, res: any) => res.status(201).json({ body: req.body })),
    listApiKeys: jest.fn((req: any, res: any) => res.status(200).json({ userId: req.user.id })),
    revokeApiKey: jest.fn((req: any, res: any) => res.status(200).json({ id: req.params.id })),
  };
  return {
    ApiKeyController: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

import apiKeyRoutes from '../apiKeyRoutes';
import { requireAuth } from '../../middlewares/authMiddleware';

const controller = jest.requireMock('../../controllers/ApiKeyController').__mocks;

const app = express();
app.use(express.json());
app.use('/api/api-keys', apiKeyRoutes);

const asUser = { 'x-test-user': 'user-1' };

const ROUTES = [
  ['post', '/api/api-keys'],
  ['get', '/api/api-keys'],
  ['delete', '/api/api-keys/key-1'],
] as const;

describe('apiKeyRoutes (#1114)', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('auth guard', () => {
    it.each(ROUTES)('%s %s rejects unauthenticated requests with 401', async (method, url) => {
      const res = await request(app)[method](url).send({ name: 'ci' });

      expect(res.status).toBe(401);
      expect(res.body.type).toBe('UNAUTHORIZED');
      expect(Object.values(controller).every((fn: any) => fn.mock.calls.length === 0)).toBe(true);
    });

    it('runs requireAuth before body validation', async () => {
      const res = await request(app).post('/api/api-keys').send({});

      // A missing name would be a 400, but the guard answers first.
      expect(res.status).toBe(401);
      expect(requireAuth).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST /', () => {
    it('creates a key for a valid body', async () => {
      const res = await request(app)
        .post('/api/api-keys')
        .set(asUser)
        .send({ name: 'ci', scopes: ['read-only', 'upload'], permissions: ['songs:read'] });

      expect(res.status).toBe(201);
      expect(controller.createApiKey).toHaveBeenCalledTimes(1);
      expect(res.body.body).toEqual({
        name: 'ci',
        scopes: ['read-only', 'upload'],
        permissions: ['songs:read'],
      });
    });

    it('rejects a missing name with a 400 validation error', async () => {
      const res = await request(app).post('/api/api-keys').set(asUser).send({});

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.details.map((d: any) => d.field)).toContain('name');
      expect(controller.createApiKey).not.toHaveBeenCalled();
    });

    it('rejects an empty-string name', async () => {
      const res = await request(app).post('/api/api-keys').set(asUser).send({ name: '' });

      expect(res.status).toBe(400);
      expect(controller.createApiKey).not.toHaveBeenCalled();
    });

    it('rejects an unknown scope', async () => {
      const res = await request(app)
        .post('/api/api-keys')
        .set(asUser)
        .send({ name: 'ci', scopes: ['superuser'] });

      expect(res.status).toBe(400);
      expect(res.body.details.map((d: any) => d.field)).toContain('scopes');
      expect(controller.createApiKey).not.toHaveBeenCalled();
    });

    it('rejects non-string permissions', async () => {
      const res = await request(app)
        .post('/api/api-keys')
        .set(asUser)
        .send({ name: 'ci', permissions: [42] });

      expect(res.status).toBe(400);
      expect(controller.createApiKey).not.toHaveBeenCalled();
    });

    it('strips fields that are not on the DTO before reaching the controller', async () => {
      const res = await request(app)
        .post('/api/api-keys')
        .set(asUser)
        .send({ name: 'ci', userId: 'someone-else' });

      expect(res.status).toBe(201);
      expect(res.body.body).toEqual({ name: 'ci' });
    });
  });

  describe('GET /', () => {
    it('lists keys for the authenticated user', async () => {
      const res = await request(app).get('/api/api-keys').set(asUser);

      expect(res.status).toBe(200);
      expect(res.body.userId).toBe('user-1');
      expect(controller.listApiKeys).toHaveBeenCalledTimes(1);
    });
  });

  describe('DELETE /:id', () => {
    it('passes the id param to revokeApiKey', async () => {
      const res = await request(app).delete('/api/api-keys/key-123').set(asUser);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe('key-123');
      expect(controller.revokeApiKey).toHaveBeenCalledTimes(1);
    });

    it('does not match DELETE without an id', async () => {
      const res = await request(app).delete('/api/api-keys').set(asUser);

      expect(res.status).toBe(404);
      expect(controller.revokeApiKey).not.toHaveBeenCalled();
    });
  });
});
