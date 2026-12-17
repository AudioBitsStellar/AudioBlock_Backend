import { EventEmitter } from 'events';
import express from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => {
  const logger: any = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = jest.fn(() => logger);
  return { __esModule: true, default: logger };
});

import activityStreamRoutes, { broadcastOnChainEvent } from '../activityStreamRoutes';

const logger = jest.requireMock('../../config/logger').default;

/** The handler registered for GET /onchain/stream. */
function streamHandler(): (req: any, res: any) => void {
  const layer = (activityStreamRoutes as any).stack.find(
    (l: any) => l.route?.path === '/onchain/stream',
  );
  return layer.route.stack[0].handle;
}

function fakeClient() {
  const req = new EventEmitter();
  const res = { writeHead: jest.fn(), write: jest.fn() };
  return { req, res };
}

/** Connect a fake SSE client and return it with a disconnect helper. */
function connect() {
  const client = fakeClient();
  streamHandler()(client.req, client.res);
  return { ...client, disconnect: () => client.req.emit('close') };
}

describe('activityStreamRoutes', () => {
  const connected: Array<{ disconnect: () => void }> = [];

  function track<T extends { disconnect: () => void }>(client: T): T {
    connected.push(client);
    return client;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    // The client set is module-level; drop every client so tests stay isolated.
    connected.splice(0).forEach((c) => c.disconnect());
    jest.useRealTimers();
  });

  describe('route wiring', () => {
    it('exposes only GET /onchain/stream', () => {
      const routes = (activityStreamRoutes as any).stack
        .filter((l: any) => l.route)
        .map((l: any) => ({ path: l.route.path, methods: Object.keys(l.route.methods) }));

      expect(routes).toEqual([{ path: '/onchain/stream', methods: ['get'] }]);
    });

    it('returns 404 for other methods on the stream path', async () => {
      // supertest needs real timers to drive the HTTP round trip.
      jest.useRealTimers();
      const app = express();
      app.use('/api/activity', activityStreamRoutes);

      const res = await request(app).post('/api/activity/onchain/stream');

      expect(res.status).toBe(404);
    });
  });

  describe('GET /onchain/stream', () => {
    it('opens an SSE stream with no-buffering headers', () => {
      const { res } = track(connect());

      expect(res.writeHead).toHaveBeenCalledWith(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
    });

    it('sends an initial keepalive comment', () => {
      const { res } = track(connect());

      expect(res.write).toHaveBeenNthCalledWith(1, ':ok\n\n');
    });

    it('sends a heartbeat every 15 seconds', () => {
      const { res } = track(connect());
      res.write.mockClear();

      jest.advanceTimersByTime(14999);
      expect(res.write).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(res.write).toHaveBeenCalledWith(':heartbeat\n\n');

      jest.advanceTimersByTime(15000);
      expect(res.write).toHaveBeenCalledTimes(2);
    });

    it('stops the heartbeat once the client disconnects', () => {
      const client = connect();
      client.res.write.mockClear();

      client.disconnect();
      jest.advanceTimersByTime(60000);

      expect(client.res.write).not.toHaveBeenCalled();
    });

    it('stops the heartbeat and drops the client when a heartbeat write fails', () => {
      const client = track(connect());
      client.res.write.mockImplementation(() => {
        throw new Error('socket closed');
      });

      jest.advanceTimersByTime(15000);
      client.res.write.mockClear();
      jest.advanceTimersByTime(45000);
      broadcastOnChainEvent({ type: 'transfer' });

      expect(client.res.write).not.toHaveBeenCalled();
    });

    it('logs the client count on connect and disconnect', () => {
      const first = track(connect());
      track(connect());

      expect(logger.info).toHaveBeenLastCalledWith(
        { totalClients: 2 },
        'SSE client connected to onchain stream',
      );

      first.disconnect();
      expect(logger.info).toHaveBeenLastCalledWith(
        { totalClients: 1 },
        'SSE client disconnected from onchain stream',
      );
    });
  });

  describe('broadcastOnChainEvent', () => {
    it('writes the event as an SSE data frame to every connected client', () => {
      const a = track(connect());
      const b = track(connect());
      const event = { type: 'royalty_paid', amount: '100', ledger: 42 };

      broadcastOnChainEvent(event);

      const frame = `data: ${JSON.stringify(event)}\n\n`;
      expect(a.res.write).toHaveBeenLastCalledWith(frame);
      expect(b.res.write).toHaveBeenLastCalledWith(frame);
    });

    it('is a no-op when nobody is connected', () => {
      expect(() => broadcastOnChainEvent({ type: 'transfer' })).not.toThrow();
    });

    it('no longer writes to a client after it disconnects', () => {
      const gone = connect();
      const stays = track(connect());
      gone.disconnect();
      gone.res.write.mockClear();

      broadcastOnChainEvent({ type: 'transfer' });

      expect(gone.res.write).not.toHaveBeenCalled();
      expect(stays.res.write).toHaveBeenLastCalledWith('data: {"type":"transfer"}\n\n');
    });

    it('drops a client whose write throws and still reaches the others', () => {
      const broken = track(connect());
      const healthy = track(connect());
      broken.res.write.mockImplementation(() => {
        throw new Error('EPIPE');
      });

      expect(() => broadcastOnChainEvent({ seq: 1 })).not.toThrow();
      expect(healthy.res.write).toHaveBeenLastCalledWith('data: {"seq":1}\n\n');

      broken.res.write.mockClear();
      broadcastOnChainEvent({ seq: 2 });

      expect(broken.res.write).not.toHaveBeenCalled();
      expect(healthy.res.write).toHaveBeenLastCalledWith('data: {"seq":2}\n\n');
    });

    it('serialises nested payloads into a single data line', () => {
      const client = track(connect());

      broadcastOnChainEvent({ type: 'mint', meta: { title: 'Line\nBreak' } });

      const frame = client.res.write.mock.calls.at(-1)[0] as string;
      expect(frame.startsWith('data: ')).toBe(true);
      expect(frame.endsWith('\n\n')).toBe(true);
      expect(frame.slice(0, -2)).not.toContain('\n');
    });
  });
});
