import { EventEmitter } from 'events';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { level: 'info', info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import logger from '../../config/logger';
import { redactWebhookSecretPath, requestLoggerMiddleware } from '../requestLogger';

const mockLogger = logger as unknown as {
  level: string;
  info: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
  debug: jest.Mock;
};

function build(reqOverrides: Record<string, unknown> = {}, statusCode = 200) {
  const req: any = {
    headers: {},
    method: 'GET',
    originalUrl: '/api/songs',
    ip: '1.2.3.4',
    ...reqOverrides,
  };
  const res: any = new EventEmitter();
  res.statusCode = statusCode;
  res.setHeader = jest.fn();
  const next = jest.fn();
  return { req, res, next };
}

describe('redactWebhookSecretPath', () => {
  it('masks the secret segment of the email-events webhook path', () => {
    expect(redactWebhookSecretPath('/api/email-events/s3cr3t')).toBe(
      '/api/email-events/[REDACTED]',
    );
  });

  it('keeps the query string while masking the secret', () => {
    expect(redactWebhookSecretPath('/api/email-events/s3cr3t?x=1')).toBe(
      '/api/email-events/[REDACTED]?x=1',
    );
  });

  it('leaves unrelated paths untouched', () => {
    expect(redactWebhookSecretPath('/api/songs/123')).toBe('/api/songs/123');
  });

  it('leaves the bare webhook prefix and empty input untouched', () => {
    expect(redactWebhookSecretPath('/api/email-events/')).toBe('/api/email-events/');
    expect(redactWebhookSecretPath('')).toBe('');
  });

  it('does not mask a look-alike path that is not anchored at the start', () => {
    expect(redactWebhookSecretPath('/v2/api/email-events/abc')).toBe('/v2/api/email-events/abc');
  });
});

describe('requestLoggerMiddleware', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLogger.level = 'info';
  });

  it('calls next() with no arguments and registers a finish listener', () => {
    const { req, res, next } = build();

    requestLoggerMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.listenerCount('finish')).toBe(1);
  });

  it('generates a request id and echoes it in X-Request-Id when none is sent', () => {
    const { req, res, next } = build();

    requestLoggerMiddleware(req, res, next);

    expect(req.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', req.id);
  });

  it('reuses an incoming x-request-id header', () => {
    const { req, res, next } = build({ headers: { 'x-request-id': 'abc-123' } });

    requestLoggerMiddleware(req, res, next);

    expect(req.id).toBe('abc-123');
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', 'abc-123');
  });

  it.each([
    ['empty string', ''],
    ['array value', ['a', 'b']],
  ])('ignores a malformed x-request-id (%s) and generates a new id', (_label, value) => {
    const { req, res, next } = build({ headers: { 'x-request-id': value } });

    requestLoggerMiddleware(req, res, next);

    expect(req.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('logs a completed 2xx request at info level with request metadata', () => {
    const { req, res, next } = build({
      method: 'POST',
      user: { id: 'u1' },
      headers: { 'user-agent': 'jest', 'content-length': '42' },
    });
    requestLoggerMiddleware(req, res, next);

    res.emit('finish');

    expect(mockLogger.info).toHaveBeenCalledTimes(1);
    const [fields, message] = mockLogger.info.mock.calls[0];
    expect(fields).toMatchObject({
      reqId: req.id,
      method: 'POST',
      route: '/api/songs',
      status: 200,
      ip: '1.2.3.4',
      userId: 'u1',
      userAgent: 'jest',
      requestBodyBytes: 42,
    });
    expect(typeof fields.durationMs).toBe('number');
    expect(message).toMatch(/^POST \/api\/songs 200 \(\d+ms\)$/);
  });

  it('omits requestBodyBytes when there is no content-length header', () => {
    const { req, res, next } = build();
    requestLoggerMiddleware(req, res, next);

    res.emit('finish');

    expect(mockLogger.info.mock.calls[0][0]).not.toHaveProperty('requestBodyBytes');
  });

  it.each([
    [404, 'warn'],
    [500, 'error'],
    [503, 'error'],
  ] as const)('logs status %i at %s level', (status, level) => {
    const { req, res, next } = build({}, status);
    requestLoggerMiddleware(req, res, next);

    res.emit('finish');

    expect(mockLogger[level]).toHaveBeenCalledTimes(1);
  });

  it('redacts the webhook secret in the logged route and message', () => {
    const { req, res, next } = build({ originalUrl: '/api/email-events/topsecret' });
    requestLoggerMiddleware(req, res, next);

    res.emit('finish');

    const [fields, message] = mockLogger.info.mock.calls[0];
    expect(fields.route).toBe('/api/email-events/[REDACTED]');
    expect(message).not.toContain('topsecret');
  });

  it('does not log before the response finishes', () => {
    const { req, res, next } = build();

    requestLoggerMiddleware(req, res, next);

    expect(mockLogger.info).not.toHaveBeenCalled();
  });

  describe('debug body logging', () => {
    it('does not log the body unless the logger level is debug', () => {
      const { req, res, next } = build({ body: { title: 'x' } });

      requestLoggerMiddleware(req, res, next);

      expect(mockLogger.debug).not.toHaveBeenCalled();
    });

    it('logs the body with sensitive fields redacted, including nested ones', () => {
      mockLogger.level = 'debug';
      const { req, res, next } = build({
        body: {
          title: 'song',
          password: 'hunter2',
          nested: { apiKey: 'k', ok: 1 },
          list: [{ otp: '1' }],
        },
      });

      requestLoggerMiddleware(req, res, next);

      expect(mockLogger.debug).toHaveBeenCalledWith(
        {
          reqId: req.id,
          body: {
            title: 'song',
            password: '[REDACTED]',
            nested: { apiKey: '[REDACTED]', ok: 1 },
            list: [{ otp: '[REDACTED]' }],
          },
        },
        'request body',
      );
    });

    it('skips body logging when the body is empty or missing', () => {
      mockLogger.level = 'debug';
      const { req, res, next } = build();

      requestLoggerMiddleware(req, res, next);

      expect(mockLogger.debug).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith();
    });

    it('truncates a body larger than 1024 bytes', () => {
      mockLogger.level = 'debug';
      const { req, res, next } = build({ body: { blob: 'a'.repeat(5000) } });

      requestLoggerMiddleware(req, res, next);

      const logged = mockLogger.debug.mock.calls[0][0].body as string;
      expect(typeof logged).toBe('string');
      expect(logged.endsWith('...')).toBe(true);
      expect(logged.length).toBe(1024 + 3);
    });

    it('marks structures deeper than 5 levels as [max-depth]', () => {
      mockLogger.level = 'debug';
      const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };
      const { req, res, next } = build({ body: deep });

      requestLoggerMiddleware(req, res, next);

      const logged = JSON.stringify(mockLogger.debug.mock.calls[0][0].body);
      expect(logged).toContain('[max-depth]');
    });
  });

  describe('header redaction', () => {
    it('never lets sensitive header values reach the logger', () => {
      const { req, res, next } = build({
        headers: {
          authorization: 'Bearer secret-token',
          cookie: 'sid=abc',
          'x-api-key': 'key-123',
          'user-agent': 'jest',
        },
      });
      requestLoggerMiddleware(req, res, next);

      res.emit('finish');

      const serialized = JSON.stringify(mockLogger.info.mock.calls[0]);
      expect(serialized).not.toContain('secret-token');
      expect(serialized).not.toContain('sid=abc');
      expect(serialized).not.toContain('key-123');
    });

    it('tolerates array-valued and undefined headers without throwing', () => {
      const { req, res, next } = build({
        headers: {
          'set-cookie': ['a=1', 'b=2'],
          'x-forwarded-for': ['1.1.1.1', '2.2.2.2'],
          odd: undefined,
        },
      });
      requestLoggerMiddleware(req, res, next);

      expect(() => res.emit('finish')).not.toThrow();
      expect(mockLogger.info).toHaveBeenCalledTimes(1);
    });
  });
});
