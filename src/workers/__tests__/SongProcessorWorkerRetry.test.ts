const mockGetChannel = jest.fn();

jest.mock('../../config/rabbitmq', () => ({
  getChannel: mockGetChannel,
  MAIN_QUEUE: 'song_processing',
  DLQ: 'song_processing_dlq',
  closeRabbitMQConnection: jest.fn(),
}));
jest.mock('../../config/db', () => ({
  __esModule: true,
  default: {
    getRepository: jest.fn(() => ({
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(),
    })),
  },
}));
jest.mock('../../services/TransactionLogService', () => ({
  TransactionLogService: jest.fn().mockImplementation(() => ({ log: jest.fn() })),
}));
jest.mock('../../services/Song/SongVersionService', () => ({
  SongVersionService: jest.fn().mockImplementation(() => ({ createVersion: jest.fn() })),
}));
jest.mock('../../services/PinataService', () => ({
  PinataService: {
    uploadFile: jest.fn(),
    uploadJSON: jest.fn(),
  },
}));
jest.mock('../../services/Soroban/SorobanService', () => ({
  SorobanService: jest.fn(),
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../utils/ffmpeg', () => ({
  transcodeToHLS: jest.fn(),
  analyzeLoudness: jest.fn(),
  generateWaveformPeaks: jest.fn(),
}));
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PutObjectCommand: jest.fn(),
}));
jest.mock('../../services/MetricsService', () => ({
  updateRabbitMQQueueDepth: jest.fn(),
}));

const mockRegisterWorkerQueue = jest.fn();
jest.mock('../../utils/gracefulShutdown', () => ({
  registerWorkerQueue: mockRegisterWorkerQueue,
}));

import { resetWorkerHealthForTests, startSongWorker } from '../SongProcessorWorker';

function makeChannel() {
  return {
    prefetch: jest.fn().mockResolvedValue(undefined),
    assertQueue: jest.fn().mockResolvedValue(undefined),
    consume: jest.fn(),
    ack: jest.fn(),
    nack: jest.fn(),
    sendToQueue: jest.fn(),
  };
}

function makeMessage(payload: object) {
  return { content: Buffer.from(JSON.stringify(payload)) };
}

describe('song worker retry and failure handling', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    resetWorkerHealthForTests();
    process.env = { ...originalEnv, WORKER_PREFETCH: '1' };
    mockRegisterWorkerQueue.mockReturnValue({
      handle: jest.fn((_message, callback) => callback(() => true)),
      setConsumerTag: jest.fn(),
    });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('starts the consumer and requeues a failed message with a bounded backoff', async () => {
    const channel = makeChannel();
    let consumeMessage: (message: any) => Promise<void> = async () => {};
    channel.consume.mockImplementation(
      (_queue: string, callback: (message: any) => Promise<void>) => {
        consumeMessage = callback;
        return Promise.resolve({ consumerTag: 'song-worker' });
      },
    );
    mockGetChannel.mockReturnValue(channel);

    await expect(startSongWorker()).resolves.toBe(true);

    const message = makeMessage({ songId: 'song-1', fileId: 'file-1', attempt: 1 });
    await consumeMessage(message);

    expect(channel.sendToQueue).toHaveBeenCalledWith(
      'song_processing',
      expect.any(Buffer),
      expect.objectContaining({ persistent: true, expiration: '120000' }),
    );
    expect(JSON.parse(channel.sendToQueue.mock.calls[0][1].toString())).toMatchObject({
      songId: 'song-1',
      fileId: 'file-1',
      attempt: 2,
    });
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('sends a poison message to the dead-letter queue instead of retrying forever', async () => {
    const channel = makeChannel();
    let consumeMessage: (message: any) => Promise<void> = async () => {};
    channel.consume.mockImplementation(
      (_queue: string, callback: (message: any) => Promise<void>) => {
        consumeMessage = callback;
        return Promise.resolve({ consumerTag: 'song-worker' });
      },
    );
    mockGetChannel.mockReturnValue(channel);

    await startSongWorker();
    const message = makeMessage({ songId: 'song-2', fileId: 'file-2', attempt: 2 });
    await consumeMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
    expect(channel.sendToQueue).not.toHaveBeenCalled();
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('does not retry malformed messages', async () => {
    const channel = makeChannel();
    let consumeMessage: (message: any) => Promise<void> = async () => {};
    channel.consume.mockImplementation(
      (_queue: string, callback: (message: any) => Promise<void>) => {
        consumeMessage = callback;
        return Promise.resolve({ consumerTag: 'song-worker' });
      },
    );
    mockGetChannel.mockReturnValue(channel);

    await startSongWorker();
    const message = { content: Buffer.from('{not-json') };
    await consumeMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
    expect(channel.sendToQueue).not.toHaveBeenCalled();
  });
});
