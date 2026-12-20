jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { Application } from 'express';
import { BatchService } from '../BatchService';

describe('BatchService.dispatch', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('dispatches a sub-request and resolves its JSON response', async () => {
    const app = {
      handle: jest.fn((req: any, res: any) => {
        expect(req.method).toBe('POST');
        expect(req.path).toBe('/api/items');
        expect(req.query).toEqual({ page: '2' });
        expect(req.body).toEqual({ name: 'item' });
        expect(req.headers.authorization).toBe('Bearer token');
        res.status(201).json({ id: 'item-1' });
      }),
    } as unknown as Application;
    const service = new BatchService(app);

    await expect(
      service.dispatch(
        { method: 'post', path: '/api/items?page=2', body: { name: 'item' } },
        { authorization: 'Bearer token', ignored: ['a', 'b'] },
      ),
    ).resolves.toEqual({ status: 201, body: { id: 'item-1' } });
  });

  it('propagates an application handler error', async () => {
    jest.useFakeTimers();
    const app = {
      handle: jest.fn(() => {
        throw new Error('handler failed');
      }),
    } as unknown as Application;
    const service = new BatchService(app);

    await expect(service.dispatch({ method: 'GET', path: '/api/items' }, {})).rejects.toThrow(
      'handler failed',
    );
    jest.clearAllTimers();
  });

  it('times out when the application never responds', async () => {
    jest.useFakeTimers();
    const app = { handle: jest.fn() } as unknown as Application;
    const service = new BatchService(app);
    const resultPromise = service.dispatch({ method: 'GET', path: '/api/items' }, {});

    await jest.advanceTimersByTimeAsync(30_000);

    await expect(resultPromise).resolves.toEqual({
      status: 504,
      body: { error: 'Sub-request timed out' },
    });
  });
});
