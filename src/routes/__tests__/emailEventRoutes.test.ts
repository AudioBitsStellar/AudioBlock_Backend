import express from 'express';
import request from 'supertest';

const mockHandle = jest.fn((req, res) =>
  res.status(200).json({ success: true, processed: Array.isArray(req.body) ? req.body.length : 0 }),
);

jest.mock('../../controllers/EmailEventController', () => ({
  EmailEventController: jest.fn().mockImplementation(() => ({ handleProviderEvents: mockHandle })),
}));

import routes from '../emailEventRoutes';

const app = express();
app.use(express.json());
app.use('/api/email-events', routes);

describe('emailEvent routes', () => {
  const secretBefore = process.env.EMAIL_EVENTS_WEBHOOK_SECRET;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.EMAIL_EVENTS_WEBHOOK_SECRET = 'correct-secret';
  });

  afterAll(() => {
    if (secretBefore === undefined) delete process.env.EMAIL_EVENTS_WEBHOOK_SECRET;
    else process.env.EMAIL_EVENTS_WEBHOOK_SECRET = secretBefore;
  });

  it('wires a request with the correct secret to the controller', async () => {
    const response = await request(app)
      .post('/api/email-events/correct-secret')
      .send([{ type: 'bounce' }, { type: 'complaint' }]);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, processed: 2 });
    expect(mockHandle).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for a wrong secret without calling the controller', async () => {
    const response = await request(app).post('/api/email-events/wrong-secret').send([]);
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ success: false, type: 'NOT_FOUND' });
    expect(mockHandle).not.toHaveBeenCalled();
  });

  it('rejects a secret that differs only in length (prefix of the real one)', async () => {
    const response = await request(app).post('/api/email-events/correct-secre').send([]);
    expect(response.status).toBe(404);
    expect(mockHandle).not.toHaveBeenCalled();
  });

  it('fails closed with 404 when no secret is configured', async () => {
    delete process.env.EMAIL_EVENTS_WEBHOOK_SECRET;
    const response = await request(app).post('/api/email-events/anything').send([]);
    expect(response.status).toBe(404);
    expect(mockHandle).not.toHaveBeenCalled();
  });

  it('only accepts POST and requires a secret path segment', async () => {
    expect((await request(app).get('/api/email-events/correct-secret')).status).toBe(404);
    expect((await request(app).post('/api/email-events').send([])).status).toBe(404);
    expect(mockHandle).not.toHaveBeenCalled();
  });
});
