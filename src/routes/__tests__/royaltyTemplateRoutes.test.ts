import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/RoyaltyTemplateController', () => {
  const make = (name: string) =>
    jest.fn((req: any, res: any) => res.status(200).json({ handler: name, params: req.params }));
  const handlers = {
    create: make('create'),
    list: make('list'),
    get: make('get'),
    update: make('update'),
    delete: make('delete'),
  };
  return {
    RoyaltyTemplateController: jest.fn().mockImplementation(() => handlers),
    __handlers: handlers,
  };
});

jest.mock('../../middlewares/authMiddleware', () => ({
  // Header-driven stand-in for authArtistMiddleware: no token => 401, non-artist => 403.
  authArtistMiddleware: (req: any, res: any, next: any) => {
    const role = req.header('x-test-role');
    if (!req.header('authorization')) return res.status(401).json({ success: false });
    if (role !== 'ARTIST' && role !== 'ADMIN') return res.status(403).json({ success: false });
    return next();
  },
}));

import routes from '../royaltyTemplateRoutes';

const handlers = jest.requireMock('../../controllers/RoyaltyTemplateController').__handlers;

const app = express();
app.use(express.json());
app.use('/api/royalty-templates', routes);

const ARTIST = { authorization: 'Bearer test', 'x-test-role': 'ARTIST' };
const LISTENER = { authorization: 'Bearer test', 'x-test-role': 'LISTENER' };

const ROUTES: Array<['get' | 'post' | 'put' | 'delete', string, string]> = [
  ['post', '/api/royalty-templates', 'create'],
  ['get', '/api/royalty-templates', 'list'],
  ['get', '/api/royalty-templates/t1', 'get'],
  ['put', '/api/royalty-templates/t1', 'update'],
  ['delete', '/api/royalty-templates/t1', 'delete'],
];

describe('royaltyTemplateRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  describe.each(ROUTES)('%s %s', (verb, path, handler) => {
    it('rejects unauthenticated requests', async () => {
      const res = await (request(app) as any)[verb](path);

      expect(res.status).toBe(401);
      expect(handlers[handler]).not.toHaveBeenCalled();
    });

    it('rejects authenticated non-artist users', async () => {
      const res = await (request(app) as any)[verb](path).set(LISTENER);

      expect(res.status).toBe(403);
      expect(handlers[handler]).not.toHaveBeenCalled();
    });

    it('routes artists to the expected controller method', async () => {
      const res = await (request(app) as any)[verb](path).set(ARTIST);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(handler);
      expect(handlers[handler]).toHaveBeenCalledTimes(1);
    });
  });

  it('allows admins through the artist guard', async () => {
    const res = await request(app)
      .get('/api/royalty-templates')
      .set({ authorization: 'Bearer test', 'x-test-role': 'ADMIN' });

    expect(res.status).toBe(200);
  });

  it('passes the :id param and JSON body to the controller', async () => {
    const res = await request(app)
      .put('/api/royalty-templates/tmpl-9')
      .set(ARTIST)
      .send({ name: 'Split' });

    expect(res.body.params).toEqual({ id: 'tmpl-9' });
    expect(handlers.update.mock.calls[0][0].body).toEqual({ name: 'Split' });
  });

  it('guards unknown paths too (router-level middleware), so they 401 when unauthenticated', async () => {
    expect((await request(app).get('/api/royalty-templates/t1/extra')).status).toBe(401);
    expect((await request(app).get('/api/royalty-templates/t1/extra').set(ARTIST)).status).toBe(
      404,
    );
  });
});
