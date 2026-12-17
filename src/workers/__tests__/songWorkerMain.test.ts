const mockInitialize = jest.fn();
const mockInitRabbitMQ = jest.fn();
const mockStartSongWorker = jest.fn();
const mockStartRoleHealthServer = jest.fn();
const mockHealthClose = jest.fn();

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { initialize: mockInitialize, isInitialized: false, destroy: jest.fn() },
}));
jest.mock('../../config/rabbitmq', () => ({
  initRabbitMQ: mockInitRabbitMQ,
  closeRabbitMQConnection: jest.fn(),
}));
jest.mock('../SongProcessorWorker', () => ({
  startSongWorker: mockStartSongWorker,
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../utils/roleHealthServer', () => ({
  resolveHealthPort: jest.fn(() => 1234),
  startRoleHealthServer: mockStartRoleHealthServer,
}));

import { main } from '../songWorkerMain';

describe('song worker main startup', () => {
  let processOnSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockInitialize.mockResolvedValue(undefined);
    mockInitRabbitMQ.mockResolvedValue(undefined);
    mockStartSongWorker.mockResolvedValue(true);
    mockHealthClose.mockResolvedValue(undefined);
    mockStartRoleHealthServer.mockResolvedValue({ close: mockHealthClose });
    processOnSpy = jest.spyOn(process, 'on').mockImplementation((() => process) as never);
  });

  afterEach(() => {
    processOnSpy.mockRestore();
  });

  it('initializes dependencies and becomes ready only after the consumer starts', async () => {
    await main();

    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(mockStartRoleHealthServer).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'worker', port: 1234, isReady: expect.any(Function) }),
    );
    expect(mockInitRabbitMQ).toHaveBeenCalledTimes(1);
    expect(mockStartSongWorker).toHaveBeenCalledTimes(1);
    expect(mockStartRoleHealthServer.mock.calls[0][0].isReady()).toBe(true);
  });

  it('fails startup when the consumer cannot start instead of reporting readiness', async () => {
    mockStartSongWorker.mockResolvedValue(false);

    await expect(main()).rejects.toThrow('Song consumer did not start');
    expect(mockStartRoleHealthServer.mock.calls[0][0].isReady()).toBe(false);
  });

  it('does not continue startup after RabbitMQ initialization rejects', async () => {
    mockInitRabbitMQ.mockRejectedValue(new Error('RabbitMQ unavailable'));

    await expect(main()).rejects.toThrow('RabbitMQ unavailable');
    expect(mockStartSongWorker).not.toHaveBeenCalled();
  });
});
