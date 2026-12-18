import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/OEmbedController', () => ({
  OEmbedController: {
    getOEmbed: jest.fn((req: any, res: any) => res.status(200).json({ query: req.query })),
  },
}));

import routes from '../oembedRoutes';
import { OEmbedController } from '../../controllers/OEmbedController';

const app = express();
app.use('/api/oembed', routes);

const getOEmbed = OEmbedController.getOEmbed as unknown as jest.Mock;

describe('oembedRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is public: serves unauthenticated requests via the controller', async () => {
    const res = await request(app).get('/api/oembed').query({ url: 'https://example.com/song/1' });

    expect(res.status).toBe(200);
    expect(res.body.query).toEqual({ url: 'https://example.com/song/1' });
    expect(getOEmbed).toHaveBeenCalledTimes(1);
  });

  it('forwards optional maxwidth/maxheight/format query params', async () => {
    const res = await request(app).get('/api/oembed').query({
      url: 'https://example.com/song/1',
      maxwidth: '400',
      maxheight: '200',
      format: 'json',
    });

    expect(res.body.query).toEqual({
      url: 'https://example.com/song/1',
      maxwidth: '400',
      maxheight: '200',
      format: 'json',
    });
  });

  it('adds public Cache-Control and an ETag to responses', async () => {
    const res = await request(app).get('/api/oembed').query({ url: 'x' });

    expect(res.headers['cache-control']).toContain('public');
    expect(res.headers['cache-control']).toContain('max-age=300');
    expect(res.headers.etag).toBeDefined();
  });

  it('returns 304 without invoking the body again semantics when If-None-Match matches', async () => {
    const first = await request(app).get('/api/oembed').query({ url: 'x' });
    const second = await request(app)
      .get('/api/oembed')
      .query({ url: 'x' })
      .set('If-None-Match', first.headers.etag);

    expect(second.status).toBe(304);
    expect(second.text).toBe('');
  });

  it('lets controller error responses (e.g. 404) pass through uncached by the ETag layer', async () => {
    getOEmbed.mockImplementationOnce((_req: any, res: any) =>
      res.status(404).json({ success: false, message: 'not found' }),
    );

    const res = await request(app).get('/api/oembed').query({ url: 'missing' });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: 'not found' });
  });

  it('only exposes GET on the root path', async () => {
    expect((await request(app).post('/api/oembed')).status).toBe(404);
    expect((await request(app).get('/api/oembed/extra')).status).toBe(404);
  });
});
