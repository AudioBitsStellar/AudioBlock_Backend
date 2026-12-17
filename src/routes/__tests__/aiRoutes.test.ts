import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { UserRole } from '../../entities/User';

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

jest.mock('../../config/redis', () => ({
  __esModule: true,
  default: { get: jest.fn(), set: jest.fn(), del: jest.fn(), incr: jest.fn(), expire: jest.fn() },
}));

jest.mock('../../config/logger', () => {
  const logger: any = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = jest.fn(() => logger);
  return { __esModule: true, default: logger };
});

jest.mock('../../services/AccountSuspensionService', () => ({
  AccountSuspensionService: { isSuspended: jest.fn().mockResolvedValue(false) },
}));

jest.mock('../../controllers/AiController', () => {
  const respond = (handler: string, status = 202) =>
    jest.fn((req: any, res: any) =>
      res.status(status).json({ handler, params: req.params, userId: req.user.id }),
    );
  const requestCoverArt = respond('requestCoverArt');
  const requestDescription = respond('requestDescription');
  const requestLyricsTranscription = respond('requestLyricsTranscription');
  const getGeneration = respond('getGeneration', 200);
  return {
    AiController: jest.fn().mockImplementation(() => ({
      requestCoverArt,
      requestDescription,
      requestLyricsTranscription,
      getGeneration,
    })),
    __mocks: { requestCoverArt, requestDescription, requestLyricsTranscription, getGeneration },
  };
});

import aiRoutes from '../aiRoutes';

const mocks = jest.requireMock('../../controllers/AiController').__mocks;
const { AccountSuspensionService } = jest.requireMock('../../services/AccountSuspensionService');

const JWT_SECRET = 'ai-routes-test-secret';

const app = express();
app.use(express.json());
app.use('/api/ai', aiRoutes);

function tokenFor(role: UserRole, id = 'user-1') {
  return jwt.sign({ id, role, email: `${id}@audioblock.io` }, JWT_SECRET, { expiresIn: '5m' });
}

describe('aiRoutes', () => {
  const envBefore = { JWT_SECRET: process.env.JWT_SECRET, AUTH_MODE: process.env.AUTH_MODE };

  beforeAll(() => {
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.AUTH_MODE = 'legacy';
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(envBefore)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    AccountSuspensionService.isSuspended.mockResolvedValue(false);
  });

  const routes = [
    {
      method: 'post' as const,
      path: '/api/ai/songs/song-1/cover-art',
      handler: 'requestCoverArt',
      params: { songId: 'song-1' },
      status: 202,
    },
    {
      method: 'post' as const,
      path: '/api/ai/songs/song-1/description',
      handler: 'requestDescription',
      params: { songId: 'song-1' },
      status: 202,
    },
    {
      method: 'post' as const,
      path: '/api/ai/songs/song-1/lyrics-transcription',
      handler: 'requestLyricsTranscription',
      params: { songId: 'song-1' },
      status: 202,
    },
    {
      method: 'get' as const,
      path: '/api/ai/generations/gen-1',
      handler: 'getGeneration',
      params: { id: 'gen-1' },
      status: 200,
    },
  ];

  describe.each(routes)('$method $path', ({ method, path, handler, params, status }) => {
    it('rejects a request without a bearer token with 401', async () => {
      const res = await request(app)[method](path);

      expect(res.status).toBe(401);
      expect(mocks[handler]).not.toHaveBeenCalled();
    });

    it('rejects a malformed token with 401', async () => {
      const res = await request(app)[method](path).set('Authorization', 'Bearer garbage');

      expect(res.status).toBe(401);
      expect(mocks[handler]).not.toHaveBeenCalled();
    });

    it('rejects a token signed with the wrong secret with 401', async () => {
      const forged = jwt.sign({ id: 'user-1', role: UserRole.ARTIST }, 'not-the-secret');
      const res = await request(app)[method](path).set('Authorization', `Bearer ${forged}`);

      expect(res.status).toBe(401);
      expect(mocks[handler]).not.toHaveBeenCalled();
    });

    it.each([UserRole.LISTENER, UserRole.MODERATOR])('rejects the %s role with 403', async (role) => {
      const res = await request(app)[method](path).set(
        'Authorization',
        `Bearer ${tokenFor(role)}`,
      );

      expect(res.status).toBe(403);
      expect(mocks[handler]).not.toHaveBeenCalled();
    });

    it.each([UserRole.ARTIST, UserRole.ADMIN])(
      'wires an authenticated %s to the controller',
      async (role) => {
        const res = await request(app)[method](path).set(
          'Authorization',
          `Bearer ${tokenFor(role, 'caller-1')}`,
        );

        expect(res.status).toBe(status);
        expect(res.body).toEqual({ handler, params, userId: 'caller-1' });
        expect(mocks[handler]).toHaveBeenCalledTimes(1);
      },
    );
  });

  it('rejects a suspended artist with 403', async () => {
    AccountSuspensionService.isSuspended.mockResolvedValue(true);

    const res = await request(app)
      .post('/api/ai/songs/song-1/cover-art')
      .set('Authorization', `Bearer ${tokenFor(UserRole.ARTIST)}`);

    expect(res.status).toBe(403);
    expect(mocks.requestCoverArt).not.toHaveBeenCalled();
  });

  it('rejects a token without a user id with 401', async () => {
    const noId = jwt.sign({ role: UserRole.ARTIST }, JWT_SECRET, { expiresIn: '5m' });

    const res = await request(app)
      .post('/api/ai/songs/song-1/description')
      .set('Authorization', `Bearer ${noId}`);

    expect(res.status).toBe(401);
    expect(mocks.requestDescription).not.toHaveBeenCalled();
  });

  it('does not match the generation route with the wrong method', async () => {
    const res = await request(app)
      .post('/api/ai/generations/gen-1')
      .set('Authorization', `Bearer ${tokenFor(UserRole.ARTIST)}`);

    expect(res.status).toBe(404);
    expect(mocks.getGeneration).not.toHaveBeenCalled();
  });

  it('guards unknown paths too, since auth is applied router-wide', async () => {
    const res = await request(app).get('/api/ai/does-not-exist');

    expect(res.status).toBe(401);
  });

  it('passes URL-encoded song ids through to the controller decoded', async () => {
    const res = await request(app)
      .post('/api/ai/songs/song%20with%20space/cover-art')
      .set('Authorization', `Bearer ${tokenFor(UserRole.ARTIST)}`);

    expect(res.status).toBe(202);
    expect(res.body.params).toEqual({ songId: 'song with space' });
  });
});
