import express from 'express';
import request from 'supertest';

jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

// Header-driven stand-in for the real guard: `x-test-user` authenticates the
// request. Mirrors the real middleware's 401 for a missing session.
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: jest.fn((req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) {
      return res
        .status(401)
        .json({ success: false, type: 'UNAUTHORIZED', message: 'Unauthorized' });
    }
    req.user = { id, role: 'listener' };
    next();
  }),
}));

// Same idea for Privy: `x-test-privy-user` stands in for a verified Privy token.
jest.mock('../../middlewares/privyMiddleware', () => ({
  requirePrivyAuth: jest.fn((req: any, res: any, next: any) => {
    const id = req.headers['x-test-privy-user'];
    if (!id) {
      return res
        .status(401)
        .json({ success: false, type: 'UNAUTHORIZED', message: 'Privy token required' });
    }
    req.privyUser = { id };
    next();
  }),
}));

jest.mock('../../middlewares/authRateLimiter', () => {
  const passThrough = () => jest.fn((_req: any, _res: any, next: any) => next());
  return {
    authRateLimiter: passThrough(),
    emailVerificationRateLimiter: passThrough(),
    nonceRateLimiter: passThrough(),
    passwordResetRateLimiter: passThrough(),
    resendVerificationRateLimiter: passThrough(),
    twoFactorRateLimiter: passThrough(),
  };
});

jest.mock('../../controllers/AuthController', () => {
  const handler = (name: string) =>
    jest.fn((req: any, res: any) =>
      res.status(200).json({
        handler: name,
        params: req.params,
        body: req.body,
        user: req.user,
        privyUser: req.privyUser,
      }),
    );
  const names = [
    'getUserNonce',
    'register',
    'registerListener',
    'login',
    'registerWithEmail',
    'loginWithEmail',
    'refreshToken',
    'logout',
    'introspect',
    'enableTwoFactor',
    'verifyTwoFactor',
    'disableTwoFactor',
    'validateTwoFactor',
    'verifyEmail',
    'resendVerificationEmail',
    'forgotPassword',
    'resetPassword',
    'privyLogin',
    'privyRefreshToken',
    'privyLogout',
  ];
  const mocks = Object.fromEntries(names.map((n) => [n, handler(n)]));
  return {
    AuthController: jest.fn().mockImplementation(() => mocks),
    __mocks: mocks,
  };
});

jest.mock('../../controllers/PrivyMfaController', () => ({
  privyMfaController: {
    status: jest.fn((_req: any, res: any) => res.status(200).json({ handler: 'mfaStatus' })),
    revokeSessions: jest.fn((_req: any, res: any) =>
      res.status(200).json({ handler: 'mfaRevokeSessions' }),
    ),
  },
}));

const ENV_KEYS = ['ENABLE_LEGACY_EVM_AUTH', 'CLOSED_BETA', 'CLOSED_BETA_ALLOWLIST'] as const;
const savedEnv: Record<string, string | undefined> = {};

/**
 * The closed-beta flag is read once at module load, so each scenario builds a
 * fresh router under the env it needs.
 */
function buildApp(env: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}) {
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, env);

  let routes: express.Router;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    routes = require('../authRoutes').default;
  });

  const app = express();
  app.use(express.json());
  app.use('/api/auth', routes!);
  return app;
}

const controller = jest.requireMock('../../controllers/AuthController').__mocks;
const rateLimiters = jest.requireMock('../../middlewares/authRateLimiter');
const { requireAuth } = jest.requireMock('../../middlewares/authMiddleware');
const { requirePrivyAuth } = jest.requireMock('../../middlewares/privyMiddleware');

const asUser = { 'x-test-user': 'user-1' };
const asPrivyUser = { 'x-test-privy-user': 'did:privy:abc' };

describe('authRoutes (#1116)', () => {
  beforeAll(() => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  beforeEach(() => jest.clearAllMocks());

  describe('public routes wire to the expected controller', () => {
    const app = buildApp();

    it.each([
      ['post', '/api/auth/register-email', 'registerWithEmail'],
      ['post', '/api/auth/login-email', 'loginWithEmail'],
      ['post', '/api/auth/refresh', 'refreshToken'],
      ['post', '/api/auth/logout', 'logout'],
      ['post', '/api/auth/introspect', 'introspect'],
      ['post', '/api/auth/2fa/validate', 'validateTwoFactor'],
      ['get', '/api/auth/verify-email/tok-1', 'verifyEmail'],
      ['post', '/api/auth/resend-verification', 'resendVerificationEmail'],
      ['post', '/api/auth/forgot-password', 'forgotPassword'],
      ['post', '/api/auth/reset-password/tok-1', 'resetPassword'],
      ['post', '/api/auth/privy/login', 'privyLogin'],
    ] as const)('%s %s -> %s', async (method, url, handler) => {
      const res = await request(app)[method](url).send({ email: 'a@example.com' });

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(handler);
      expect(controller[handler]).toHaveBeenCalledTimes(1);
    });

    it('forwards path tokens to the controller', async () => {
      const verify = await request(app).get('/api/auth/verify-email/abc123');
      const reset = await request(app)
        .post('/api/auth/reset-password/xyz789')
        .send({ password: 'new-pass' });

      expect(verify.body.params).toEqual({ token: 'abc123' });
      expect(reset.body.params).toEqual({ token: 'xyz789' });
      expect(reset.body.body).toEqual({ password: 'new-pass' });
    });

    it('routes Privy MFA endpoints to the Privy MFA controller', async () => {
      const status = await request(app).get('/api/auth/mfa/status');
      const revoke = await request(app).post('/api/auth/mfa/sessions/revoke');

      expect(status.body.handler).toBe('mfaStatus');
      expect(revoke.body.handler).toBe('mfaRevokeSessions');
    });

    it('applies the dedicated limiters to their routes', async () => {
      await request(app).post('/api/auth/forgot-password').send({ email: 'a@example.com' });
      await request(app).get('/api/auth/verify-email/t');
      await request(app).post('/api/auth/resend-verification').send({ email: 'a@example.com' });

      expect(rateLimiters.passwordResetRateLimiter).toHaveBeenCalledTimes(1);
      expect(rateLimiters.emailVerificationRateLimiter).toHaveBeenCalledTimes(1);
      expect(rateLimiters.resendVerificationRateLimiter).toHaveBeenCalledTimes(1);
      expect(rateLimiters.authRateLimiter).not.toHaveBeenCalled();
    });

    it('leaves /introspect without the auth rate limiter', async () => {
      await request(app).post('/api/auth/introspect').send({ token: 't' });

      expect(rateLimiters.authRateLimiter).not.toHaveBeenCalled();
    });
  });

  describe('2FA management requires a session', () => {
    const app = buildApp();

    it.each([
      ['/api/auth/2fa/enable', 'enableTwoFactor'],
      ['/api/auth/2fa/verify', 'verifyTwoFactor'],
      ['/api/auth/2fa/disable', 'disableTwoFactor'],
    ] as const)('POST %s rejects unauthenticated requests with 401', async (url, handler) => {
      const res = await request(app).post(url).send({ code: '123456' });

      expect(res.status).toBe(401);
      expect(rateLimiters.twoFactorRateLimiter).not.toHaveBeenCalled();
      expect(controller[handler]).not.toHaveBeenCalled();
    });

    it.each([
      ['/api/auth/2fa/enable', 'enableTwoFactor'],
      ['/api/auth/2fa/verify', 'verifyTwoFactor'],
      ['/api/auth/2fa/disable', 'disableTwoFactor'],
    ] as const)('POST %s reaches %s with a session', async (url, handler) => {
      const res = await request(app).post(url).set(asUser).send({ code: '123456' });

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(handler);
      expect(res.body.user).toEqual({ id: 'user-1', role: 'listener' });
      expect(requireAuth).toHaveBeenCalledTimes(1);
      expect(rateLimiters.twoFactorRateLimiter).toHaveBeenCalledTimes(1);
    });

    it('does not guard /2fa/validate, which runs mid-login', async () => {
      const res = await request(app).post('/api/auth/2fa/validate').send({ code: '123456' });

      expect(res.status).toBe(200);
      expect(requireAuth).not.toHaveBeenCalled();
    });
  });

  describe('Privy session routes require a Privy token', () => {
    const app = buildApp();

    it.each([
      ['/api/auth/privy/refresh-token', 'privyRefreshToken'],
      ['/api/auth/privy/logout', 'privyLogout'],
    ] as const)('POST %s rejects a missing Privy token with 401', async (url, handler) => {
      const res = await request(app).post(url);

      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Privy token required');
      expect(controller[handler]).not.toHaveBeenCalled();
    });

    it.each([
      ['/api/auth/privy/refresh-token', 'privyRefreshToken'],
      ['/api/auth/privy/logout', 'privyLogout'],
    ] as const)('POST %s reaches %s with a Privy token', async (url, handler) => {
      const res = await request(app).post(url).set(asPrivyUser);

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(handler);
      expect(res.body.privyUser).toEqual({ id: 'did:privy:abc' });
    });

    it('does not require a Privy token for /privy/login', async () => {
      await request(app).post('/api/auth/privy/login').send({ token: 't' });

      expect(requirePrivyAuth).not.toHaveBeenCalled();
    });
  });

  describe('legacy EVM wallet routes', () => {
    const LEGACY = [
      ['get', '/api/auth/nonce/a@example.com', 'getUserNonce'],
      ['post', '/api/auth/register', 'register'],
      ['post', '/api/auth/register-listener', 'registerListener'],
      ['post', '/api/auth/login', 'login'],
    ] as const;

    it.each(LEGACY)('%s %s answers 410 when legacy EVM auth is off', async (method, url, h) => {
      const app = buildApp();

      const res = await request(app)[method](url).send({ email: 'a@example.com' });

      expect(res.status).toBe(410);
      expect(res.body.type).toBe('GONE');
      expect(controller[h]).not.toHaveBeenCalled();
    });

    it.each(LEGACY)('%s %s reaches %s when legacy EVM auth is on', async (method, url, h) => {
      const app = buildApp({ ENABLE_LEGACY_EVM_AUTH: 'true' });

      const res = await request(app)[method](url).send({ email: 'a@example.com' });

      expect(res.status).toBe(200);
      expect(res.body.handler).toBe(h);
    });

    it('passes the email path param to getUserNonce via the nonce limiter', async () => {
      const app = buildApp({ ENABLE_LEGACY_EVM_AUTH: 'true' });

      const res = await request(app).get('/api/auth/nonce/bob@example.com');

      expect(res.body.params).toEqual({ email: 'bob@example.com' });
      expect(rateLimiters.nonceRateLimiter).toHaveBeenCalledTimes(1);
      expect(rateLimiters.authRateLimiter).not.toHaveBeenCalled();
    });
  });

  describe('closed beta gate', () => {
    it('blocks email registration for addresses off the allowlist', async () => {
      const app = buildApp({ CLOSED_BETA: 'true', CLOSED_BETA_ALLOWLIST: 'audioblocks.io' });

      const res = await request(app)
        .post('/api/auth/register-email')
        .send({ email: 'outsider@example.com' });

      expect(res.status).toBe(403);
      expect(res.body.type).toBe('CLOSED_BETA_ACTIVE');
      expect(controller.registerWithEmail).not.toHaveBeenCalled();
    });

    it('allows a domain entry on the allowlist', async () => {
      const app = buildApp({ CLOSED_BETA: 'true', CLOSED_BETA_ALLOWLIST: 'audioblocks.io' });

      const res = await request(app)
        .post('/api/auth/register-email')
        .send({ email: 'dev@audioblocks.io' });

      expect(res.status).toBe(200);
      expect(controller.registerWithEmail).toHaveBeenCalledTimes(1);
    });

    it('supports exact addresses and wildcard patterns', async () => {
      const app = buildApp({
        CLOSED_BETA: 'true',
        CLOSED_BETA_ALLOWLIST: ' vip@example.com , *@partner.org ',
      });

      const exact = await request(app)
        .post('/api/auth/register-email')
        .send({ email: 'vip@example.com' });
      const wildcard = await request(app)
        .post('/api/auth/register-email')
        .send({ email: 'anyone@partner.org' });
      const other = await request(app)
        .post('/api/auth/register-email')
        .send({ email: 'nobody@example.com' });

      expect(exact.status).toBe(200);
      expect(wildcard.status).toBe(200);
      expect(other.status).toBe(403);
    });

    it('rejects a request with no email when the beta is closed', async () => {
      const app = buildApp({ CLOSED_BETA: 'true', CLOSED_BETA_ALLOWLIST: 'audioblocks.io' });

      const res = await request(app).post('/api/auth/register-email').send({});

      expect(res.status).toBe(403);
    });

    it('gates the legacy register routes too', async () => {
      const app = buildApp({
        CLOSED_BETA: 'true',
        CLOSED_BETA_ALLOWLIST: 'audioblocks.io',
        ENABLE_LEGACY_EVM_AUTH: 'true',
      });

      const register = await request(app)
        .post('/api/auth/register')
        .send({ email: 'outsider@example.com' });
      const listener = await request(app)
        .post('/api/auth/register-listener')
        .send({ email: 'outsider@example.com' });

      expect(register.status).toBe(403);
      expect(listener.status).toBe(403);
      expect(controller.register).not.toHaveBeenCalled();
      expect(controller.registerListener).not.toHaveBeenCalled();
    });

    it('does not gate login while the beta is closed', async () => {
      const app = buildApp({ CLOSED_BETA: 'true', CLOSED_BETA_ALLOWLIST: 'audioblocks.io' });

      const res = await request(app)
        .post('/api/auth/login-email')
        .send({ email: 'outsider@example.com' });

      expect(res.status).toBe(200);
      expect(controller.loginWithEmail).toHaveBeenCalledTimes(1);
    });

    it('is open when CLOSED_BETA is unset', async () => {
      const app = buildApp();

      const res = await request(app)
        .post('/api/auth/register-email')
        .send({ email: 'outsider@example.com' });

      expect(res.status).toBe(200);
    });
  });
});
