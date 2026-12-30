import 'reflect-metadata';

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

import AppDataSource from '../../config/db';
import { Comment, COMMENT_MAX_DEPTH, COMMENT_MAX_LENGTH } from '../../entities/Comment';
import { Song } from '../../entities/Song';
import { AppError } from '../../errors/AppError';
import { CommentService } from '../CommentService';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const SONG = '33333333-3333-4333-8333-333333333333';
const COMMENT = '44444444-4444-4444-8444-444444444444';
const REPLY = '55555555-5555-4555-8555-555555555555';
const createdAt = new Date('2026-12-20T12:00:00Z');
const updatedAt = new Date('2026-12-20T12:05:00Z');

const mockQueryBuilder = {
  select: jest.fn().mockReturnThis(),
  addSelect: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  groupBy: jest.fn().mockReturnThis(),
  getRawMany: jest.fn(),
};

const mockCommentRepo = {
  create: jest.fn(),
  save: jest.fn(),
  findOne: jest.fn(),
  findAndCount: jest.fn(),
  count: jest.fn(),
  remove: jest.fn(),
  createQueryBuilder: jest.fn(() => mockQueryBuilder),
};

const mockSongRepo = { findOne: jest.fn() };

function makeComment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: COMMENT,
    userId: USER,
    songId: SONG,
    text: 'A comment',
    parentId: null,
    depth: 1,
    edited: false,
    flagged: false,
    createdAt,
    updatedAt,
    user: {
      id: USER,
      username: 'listener',
      name: 'Listener Name',
      profileImage: 'listener.png',
    } as Comment['user'],
    ...overrides,
  } as Comment;
}

let service: CommentService;

beforeEach(() => {
  jest.clearAllMocks();
  mockCommentRepo.create.mockImplementation((comment: Partial<Comment>) => ({
    ...makeComment(),
    ...comment,
  }));
  mockCommentRepo.save.mockImplementation(async (comment: Comment) => comment);
  mockSongRepo.findOne.mockResolvedValue({ id: SONG } as Song);
  mockQueryBuilder.getRawMany.mockResolvedValue([]);
  (AppDataSource.getRepository as jest.Mock).mockImplementation((entity: unknown) => {
    if (entity === Comment) return mockCommentRepo;
    if (entity === Song) return mockSongRepo;
    throw new Error('unexpected repository');
  });
  service = new CommentService();
});

const expectValidation = async (promise: Promise<unknown>) => {
  await expect(promise).rejects.toBeInstanceOf(AppError);
  await expect(promise).rejects.toMatchObject({ statusCode: 400 });
};

describe('CommentService.createComment', () => {
  it('creates a trimmed top-level comment and maps its public author fields', async () => {
    const result = await service.createComment(USER, SONG, '  A comment  ');

    expect(mockCommentRepo.create).toHaveBeenCalledWith({
      userId: USER,
      songId: SONG,
      text: 'A comment',
      parentId: null,
      depth: 1,
    });
    expect(result).toMatchObject({
      id: COMMENT,
      text: 'A comment',
      depth: 1,
      replyCount: 0,
      author: { id: USER, username: 'listener', name: 'Listener Name' },
    });
  });

  it('creates a reply at the next depth', async () => {
    mockCommentRepo.findOne.mockResolvedValue(makeComment({ id: COMMENT, depth: 2 }));

    await service.createComment(USER, SONG, 'reply', COMMENT);

    expect(mockCommentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ parentId: COMMENT, depth: 3 }),
    );
  });

  it('rejects invalid text and a missing song before saving', async () => {
    await expectValidation(service.createComment(USER, SONG, ' '.repeat(2)));
    await expectValidation(service.createComment(USER, SONG, 'x'.repeat(COMMENT_MAX_LENGTH + 1)));
    mockSongRepo.findOne.mockResolvedValue(null);

    await expect(service.createComment(USER, SONG, 'valid')).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(mockCommentRepo.save).not.toHaveBeenCalled();
  });

  it('rejects a parent from another song and nesting beyond the maximum', async () => {
    mockCommentRepo.findOne.mockResolvedValue(makeComment({ songId: OTHER_USER }));
    await expect(service.createComment(USER, SONG, 'reply', COMMENT)).rejects.toMatchObject({
      statusCode: 400,
    });

    mockCommentRepo.findOne.mockResolvedValue(makeComment({ depth: COMMENT_MAX_DEPTH }));
    await expect(service.createComment(USER, SONG, 'reply', COMMENT)).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('propagates repository failures', async () => {
    mockSongRepo.findOne.mockRejectedValue(new Error('database unavailable'));

    await expect(service.createComment(USER, SONG, 'valid')).rejects.toThrow(
      'database unavailable',
    );
  });
});

describe('CommentService.getSongComments', () => {
  it('returns newest-first page views with direct reply counts', async () => {
    const comment = makeComment();
    mockCommentRepo.findAndCount.mockResolvedValue([[comment], 1]);
    mockQueryBuilder.getRawMany.mockResolvedValue([{ parentId: COMMENT, count: '2' }]);

    const result = await service.getSongComments(SONG);

    expect(mockCommentRepo.findAndCount).toHaveBeenCalledWith({
      where: { songId: SONG, parentId: expect.anything(), flagged: false },
      relations: ['user'],
      order: { createdAt: 'DESC' },
      skip: 0,
      take: 20,
    });
    expect(result).toMatchObject({ total: 1, page: 1, limit: 20, totalPages: 1 });
    expect(result.comments[0]).toMatchObject({ id: COMMENT, replyCount: 2 });
  });

  it('clamps invalid pagination values and reports no pages for an empty result', async () => {
    mockCommentRepo.findAndCount.mockResolvedValue([[], 0]);

    const result = await service.getSongComments(SONG, -2, 1000);

    expect(mockCommentRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 100 }),
    );
    expect(result).toMatchObject({ page: 1, limit: 100, totalPages: 0 });
  });

  it('rejects invalid song ids and propagates query errors', async () => {
    await expectValidation(service.getSongComments('invalid'));
    mockCommentRepo.findAndCount.mockRejectedValue(new Error('query failed'));

    await expect(service.getSongComments(SONG)).rejects.toThrow('query failed');
  });
});

describe('CommentService.getReplies', () => {
  it('returns replies in chronological order with reply counts', async () => {
    mockCommentRepo.findOne.mockResolvedValue(makeComment());
    mockCommentRepo.findAndCount.mockResolvedValue([
      [makeComment({ id: REPLY, parentId: COMMENT })],
      1,
    ]);

    const result = await service.getReplies(COMMENT, 2, 10);

    expect(mockCommentRepo.findAndCount).toHaveBeenCalledWith({
      where: { parentId: COMMENT, flagged: false },
      relations: ['user'],
      order: { createdAt: 'ASC' },
      skip: 10,
      take: 10,
    });
    expect(result.comments[0]).toMatchObject({ id: REPLY, replyCount: 0 });
  });

  it('rejects invalid or missing parent comments', async () => {
    await expectValidation(service.getReplies('bad-id'));
    mockCommentRepo.findOne.mockResolvedValue(null);

    await expect(service.getReplies(COMMENT)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockCommentRepo.findAndCount).not.toHaveBeenCalled();
  });

  it('propagates failures while loading replies', async () => {
    mockCommentRepo.findOne.mockResolvedValue(makeComment());
    mockCommentRepo.findAndCount.mockRejectedValue(new Error('read failed'));

    await expect(service.getReplies(COMMENT)).rejects.toThrow('read failed');
  });
});

describe('CommentService.updateComment', () => {
  it('trims and marks an authored comment edited and includes its reply count', async () => {
    const comment = makeComment();
    mockCommentRepo.findOne.mockResolvedValue(comment);
    mockCommentRepo.count.mockResolvedValue(3);

    const result = await service.updateComment(USER, COMMENT, '  edited  ');

    expect(mockCommentRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'edited', edited: true }),
    );
    expect(result).toMatchObject({ text: 'edited', edited: true, replyCount: 3 });
  });

  it('rejects missing, unauthorized, expired, or invalid edits', async () => {
    await expectValidation(
      service.updateComment(USER, COMMENT, 'x'.repeat(COMMENT_MAX_LENGTH + 1)),
    );
    mockCommentRepo.findOne.mockResolvedValue(null);
    await expect(service.updateComment(USER, COMMENT, 'valid')).rejects.toMatchObject({
      statusCode: 404,
    });

    mockCommentRepo.findOne.mockResolvedValue(makeComment({ userId: OTHER_USER }));
    await expect(service.updateComment(USER, COMMENT, 'valid')).rejects.toMatchObject({
      statusCode: 403,
    });

    mockCommentRepo.findOne.mockResolvedValue(makeComment({ createdAt: new Date(0) }));
    await expect(service.updateComment(USER, COMMENT, 'valid')).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('propagates save failures', async () => {
    mockCommentRepo.findOne.mockResolvedValue(makeComment());
    mockCommentRepo.save.mockRejectedValue(new Error('write failed'));

    await expect(service.updateComment(USER, COMMENT, 'valid')).rejects.toThrow('write failed');
  });
});

describe('CommentService.deleteComment', () => {
  it('removes the authored comment', async () => {
    const comment = makeComment();
    mockCommentRepo.findOne.mockResolvedValue(comment);

    await expect(service.deleteComment(USER, COMMENT)).resolves.toBeUndefined();
    expect(mockCommentRepo.remove).toHaveBeenCalledWith(comment);
  });

  it('rejects invalid, missing, or unauthorized deletes', async () => {
    await expectValidation(service.deleteComment(USER, 'bad-id'));
    mockCommentRepo.findOne.mockResolvedValue(null);
    await expect(service.deleteComment(USER, COMMENT)).rejects.toMatchObject({ statusCode: 404 });

    mockCommentRepo.findOne.mockResolvedValue(makeComment({ userId: OTHER_USER }));
    await expect(service.deleteComment(USER, COMMENT)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('propagates removal failures', async () => {
    mockCommentRepo.findOne.mockResolvedValue(makeComment());
    mockCommentRepo.remove.mockRejectedValue(new Error('delete failed'));

    await expect(service.deleteComment(USER, COMMENT)).rejects.toThrow('delete failed');
  });
});

describe('CommentService.countRepliesFor', () => {
  it('returns numeric reply counts and skips the query for an empty input', async () => {
    mockQueryBuilder.getRawMany.mockResolvedValue([{ parentId: COMMENT, count: '4' }]);
    const countRepliesFor = (service as any).countRepliesFor.bind(service) as (
      ids: string[],
    ) => Promise<Map<string, number>>;

    await expect(countRepliesFor([COMMENT])).resolves.toEqual(new Map([[COMMENT, 4]]));
    mockCommentRepo.createQueryBuilder.mockClear();
    await expect(countRepliesFor([])).resolves.toEqual(new Map());
    expect(mockCommentRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('propagates count query failures', async () => {
    mockQueryBuilder.getRawMany.mockRejectedValue(new Error('count failed'));
    const countRepliesFor = (service as any).countRepliesFor.bind(service) as (
      ids: string[],
    ) => Promise<Map<string, number>>;

    await expect(countRepliesFor([COMMENT])).rejects.toThrow('count failed');
  });
});

describe('CommentService.toView', () => {
  it('maps public author fields and uses null when the relation is absent', () => {
    const toView = (service as any).toView.bind(service) as (
      comment: Comment,
      count: number,
    ) => unknown;

    expect(toView(makeComment({ parentId: undefined }), 2)).toMatchObject({
      parentId: null,
      replyCount: 2,
      author: { id: USER, username: 'listener', profileImage: 'listener.png' },
    });
    expect(toView(makeComment({ user: undefined }), 0)).toMatchObject({ author: null });
  });
});
