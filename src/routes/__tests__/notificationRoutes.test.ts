import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';

const mockHandlers: Record<string, jest.Mock> = {};
const mockHandlerNames = ['list', 'getPreferences', 'updatePreferences', 'markAsRead', 'markAllAsRead', 'registerDeviceToken', 'removeDeviceToken'];
for (const name of mockHandlerNames) {
  mockHandlers[name] = jest.fn((req: Request, res: Response) => res.status(200).json({ handler: name, body: req.body, id: req.params.id }));
}

jest.mock('../../controllers/NotificationController', () => ({
  NotificationController: Object.fromEntries(mockHandlerNames.map((name) => [name, mockHandlers[name]])),
}));

jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: jest.fn((req: Request, res: Response, next: NextFunction) => {
    if (req.headers.authorization !== 'Bearer valid-token') {
      res.status(401).json({ message: 'Authentication required' });
      return;
    }
    next();
  }),
}));

import notificationRoutes from '../notificationRoutes';

const app = express();
app.use(express.json());
app.use('/api/notifications', notificationRoutes);
const auth = (req: request.Test) => req.set('Authorization', 'Bearer valid-token');

describe('notificationRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['get', '/api/notifications', 'list'],
    ['get', '/api/notifications/preferences', 'getPreferences'],
    ['put', '/api/notifications/preferences', 'updatePreferences'],
    ['put', '/api/notifications/n-1/read', 'markAsRead'],
    ['post', '/api/notifications/read-all', 'markAllAsRead'],
    ['post', '/api/notifications/device-token', 'registerDeviceToken'],
    ['delete', '/api/notifications/device-token', 'removeDeviceToken'],
  ] as const)('%s %s requires authentication', async (method, url, handler) => {
    const res = await request(app)[method](url).send({ token: 'device-1' });
    expect(res.status).toBe(401);
    expect(mockHandlers[handler]).not.toHaveBeenCalled();
  });

  it.each([
    ['get', '/api/notifications', 'list'],
    ['get', '/api/notifications/preferences', 'getPreferences'],
    ['put', '/api/notifications/preferences', 'updatePreferences'],
    ['put', '/api/notifications/n-1/read', 'markAsRead'],
    ['post', '/api/notifications/read-all', 'markAllAsRead'],
    ['post', '/api/notifications/device-token', 'registerDeviceToken'],
    ['delete', '/api/notifications/device-token', 'removeDeviceToken'],
  ] as const)('%s %s wires to %s', async (method, url, handler) => {
    const res = await auth(request(app)[method](url)).send({ token: 'device-1' });
    expect(res.status).toBe(200);
    expect(res.body.handler).toBe(handler);
    expect(mockHandlers[handler]).toHaveBeenCalledTimes(1);
  });

  it('passes route params and even an empty request body through to the controller', async () => {
    const res = await auth(request(app).put('/api/notifications/edge-id/read')).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ handler: 'markAsRead', id: 'edge-id', body: {} });
  });
});
