import 'reflect-metadata';
import { Request, Response } from 'express';
import { JobController } from '../controllers/JobController';

jest.mock('../services/JobQueueService', () => ({
  JobQueueService: {
    getStats: jest.fn(),
    getDeadLetterJobs: jest.fn(),
    getJob: jest.fn(),
    warnThreshold: 100,
  },
}));

jest.mock('../utils/helpers', () => ({
  handleError: jest.fn(),
}));

jest.mock('../errors/AppError', () => ({
  AppError: {
    notFound: jest.fn((msg) => new Error(msg)),
  },
}));

import { JobQueueService } from '../services/JobQueueService';
import { handleError } from '../utils/helpers';
import { AppError } from '../errors/AppError';

function mockReq(overrides: Record<string, unknown> = {}): Request {
  return { params: {}, ...overrides } as unknown as Request;
}

function mockRes(): { res: Response; json: jest.Mock; status: jest.Mock } {
  const json = jest.fn();
  const status = jest.fn().mockReturnThis();
  return { res: { json, status } as unknown as Response, json, status };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('JobController.getJobs', () => {
  it('returns queue stats with 200 status code on success', async () => {
    const mockStats = {
      queues: { critical: 2, normal: 5, low: 1 },
      totalQueued: 8,
      dlq: 3,
      byStatus: { pending: 5, processing: 2, completed: 100, failed: 3 },
    };
    const mockDeadLetterJobs = [
      {
        id: 'job-1',
        type: 'transcode',
        status: 'failed',
        attempts: 3,
        maxAttempts: 3,
      },
    ];

    (JobQueueService.getStats as jest.Mock).mockResolvedValue(mockStats);
    (JobQueueService.getDeadLetterJobs as jest.Mock).mockResolvedValue(mockDeadLetterJobs);

    const req = mockReq();
    const { res, status, json } = mockRes();

    await JobController.getJobs(req, res);

    expect(JobQueueService.getStats).toHaveBeenCalled();
    expect(JobQueueService.getDeadLetterJobs).toHaveBeenCalledWith(50);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({
      success: true,
      data: {
        ...mockStats,
        warnThreshold: 100,
        deadLetter: mockDeadLetterJobs,
      },
    });
  });

  it('calls handleError when JobQueueService.getStats throws', async () => {
    const error = new Error('Redis connection failed');
    (JobQueueService.getStats as jest.Mock).mockRejectedValue(error);

    const req = mockReq();
    const { res } = mockRes();

    await JobController.getJobs(req, res);

    expect(handleError).toHaveBeenCalledWith(req, res, error);
  });

  it('calls handleError when JobQueueService.getDeadLetterJobs throws', async () => {
    const mockStats = {
      queues: { critical: 0, normal: 0, low: 0 },
      totalQueued: 0,
      dlq: 0,
      byStatus: { pending: 0, processing: 0, completed: 0, failed: 0 },
    };
    const error = new Error('Failed to fetch dead letter jobs');
    (JobQueueService.getStats as jest.Mock).mockResolvedValue(mockStats);
    (JobQueueService.getDeadLetterJobs as jest.Mock).mockRejectedValue(error);

    const req = mockReq();
    const { res } = mockRes();

    await JobController.getJobs(req, res);

    expect(handleError).toHaveBeenCalledWith(req, res, error);
  });
});

describe('JobController.getJob', () => {
  it('returns a single job with 200 status code when job exists', async () => {
    const mockJob = {
      id: 'job-123',
      type: 'transcode',
      priority: 'normal',
      status: 'processing',
      attempts: 1,
      maxAttempts: 3,
      createdAt: '2026-12-19T10:00:00Z',
      updatedAt: '2026-12-19T10:05:00Z',
      payload: { songId: 'song-456' },
    };

    (JobQueueService.getJob as jest.Mock).mockResolvedValue(mockJob);

    const req = mockReq({ params: { id: 'job-123' } });
    const { res, status, json } = mockRes();

    await JobController.getJob(req, res);

    expect(JobQueueService.getJob).toHaveBeenCalledWith('job-123');
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ success: true, data: mockJob });
  });

  it('throws AppError.notFound when job does not exist', async () => {
    (JobQueueService.getJob as jest.Mock).mockResolvedValue(null);
    (AppError.notFound as jest.Mock).mockReturnValue(new Error('Job not found'));

    const req = mockReq({ params: { id: 'nonexistent-job' } });
    const { res } = mockRes();

    await JobController.getJob(req, res);

    expect(JobQueueService.getJob).toHaveBeenCalledWith('nonexistent-job');
    expect(AppError.notFound).toHaveBeenCalledWith('Job not found');
    expect(handleError).toHaveBeenCalled();
  });

  it('calls handleError when JobQueueService.getJob throws', async () => {
    const error = new Error('Redis connection failed');
    (JobQueueService.getJob as jest.Mock).mockRejectedValue(error);

    const req = mockReq({ params: { id: 'job-123' } });
    const { res } = mockRes();

    await JobController.getJob(req, res);

    expect(handleError).toHaveBeenCalledWith(req, res, error);
  });

  it('extracts job id from params correctly', async () => {
    const mockJob = { id: 'job-456', status: 'completed' };
    (JobQueueService.getJob as jest.Mock).mockResolvedValue(mockJob);

    const req = mockReq({ params: { id: 'job-456' } });
    const { res } = mockRes();

    await JobController.getJob(req, res);

    expect(JobQueueService.getJob).toHaveBeenCalledWith('job-456');
  });
});
