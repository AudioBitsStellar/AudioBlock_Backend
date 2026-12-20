import express from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../services/MetricsService', () => ({
  getMetrics: jest.fn(),
  getMetricsContentType: jest.fn(),
  collectQueueDepth: jest.fn(),
}));

jest.mock('../../config/rabbitmq', () => ({
  getRawChannel: jest.fn(),
  MAIN_QUEUE: 'main',
}));

import metricsRoutes from '../metricsRoutes';
import { collectQueueDepth, getMetrics, getMetricsContentType } from '../../services/MetricsService';
import { getRawChannel } from '../../config/rabbitmq';

const app = express();
app.use('/metrics', metricsRoutes);

describe('metricsRoutes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getRawChannel as jest.Mock).mockReturnValue(null);
    (getMetricsContentType as jest.Mock).mockResolvedValue('text/plain; version=0.0.4');
    (getMetrics as jest.Mock).mockResolvedValue('audio_blocks_total 3');
  });

  it('returns rendered metrics without requiring authentication', async () => {
    const res = await request(app).get('/metrics/');
    expect(res.status).toBe(200);
    expect(res.text).toBe('audio_blocks_total 3');
    expect(res.headers['content-type']).toContain('text/plain');
    expect(getMetrics).toHaveBeenCalledTimes(1);
  });

  it('collects queue depth when a channel is available and tolerates collection failure', async () => {
    (getRawChannel as jest.Mock).mockReturnValue({ channel: true });
    (collectQueueDepth as jest.Mock).mockRejectedValue(new Error('queue unavailable'));
    const res = await request(app).get('/metrics/');
    expect(res.status).toBe(200);
    expect(collectQueueDepth).toHaveBeenCalledWith({ channel: true }, 'main');
    expect(getMetrics).toHaveBeenCalledTimes(1);
  });

  it('returns 500 when metrics rendering fails', async () => {
    (getMetrics as jest.Mock).mockRejectedValue(new Error('render failed'));
    const res = await request(app).get('/metrics/');
    expect(res.status).toBe(500);
    expect(res.text).toBe('Metrics temporarily unavailable');
  });
});
