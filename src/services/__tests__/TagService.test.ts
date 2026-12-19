import 'reflect-metadata';

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: jest.fn() },
}));

import { In } from 'typeorm';
import AppDataSource from '../../config/db';
import { TagService } from '../TagService';
import { Tag } from '../../entities/Tag';
import { SongTag } from '../../entities/SongTag';
import { Song } from '../../entities/Song';
import { AppError } from '../../errors/AppError';

const mockTagRepo = {
  find: jest.fn(),
  create: jest.fn((t: Partial<Tag>) => ({ ...t }) as Tag),
  save: jest.fn(),
};

const mockSongTagRepo = {
  find: jest.fn(),
  create: jest.fn((st: Partial<SongTag>) => ({ ...st }) as SongTag),
  save: jest.fn(async (rows: SongTag[]) => rows),
};

const mockQueryBuilder = {
  innerJoin: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  getMany: jest.fn(),
};

const mockSongRepo = {
  findOneBy: jest.fn(),
  createQueryBuilder: jest.fn(() => mockQueryBuilder),
};

function makeTag(name: string, overrides: Partial<Tag> = {}): Tag {
  return { id: `tag-${name}`, name, slug: name, category: undefined, ...overrides } as Tag;
}

function links(songId: string, count: number): SongTag[] {
  return Array.from({ length: count }, (_, i) => ({ songId, tagId: `linked-${i}` }) as SongTag);
}

let service: TagService;
let nextId: number;

beforeEach(() => {
  jest.clearAllMocks();
  nextId = 0;
  (AppDataSource.getRepository as jest.Mock).mockImplementation((entity: unknown) => {
    if (entity === Tag) return mockTagRepo;
    if (entity === SongTag) return mockSongTagRepo;
    if (entity === Song) return mockSongRepo;
    throw new Error('unexpected repository');
  });
  mockTagRepo.save.mockImplementation(async (t: Tag) => ({ ...t, id: `new-${++nextId}` }));
  mockSongRepo.findOneBy.mockResolvedValue({ id: 'song-1' } as Song);
  mockSongTagRepo.find.mockResolvedValue([]);
  mockTagRepo.find.mockResolvedValue([]);
  service = new TagService();
});

describe('TagService.listAllGroupedByCategory', () => {
  it('groups tags by category, sorted by name from the repository', async () => {
    mockTagRepo.find.mockResolvedValue([
      makeTag('afrobeats', { category: 'genre' }),
      makeTag('chill', { category: 'mood' }),
      makeTag('jazz', { category: 'genre' }),
    ]);

    const groups = await service.listAllGroupedByCategory();

    expect(mockTagRepo.find).toHaveBeenCalledWith({ order: { name: 'ASC' } });
    expect(Object.keys(groups)).toEqual(['genre', 'mood']);
    expect(groups.genre.map((t) => t.name)).toEqual(['afrobeats', 'jazz']);
    expect(groups.mood.map((t) => t.name)).toEqual(['chill']);
  });

  it('puts tags without a category under "uncategorized"', async () => {
    mockTagRepo.find.mockResolvedValue([
      makeTag('a', { category: undefined }),
      makeTag('b', { category: null as unknown as string }),
      makeTag('c', { category: '' }),
    ]);

    const groups = await service.listAllGroupedByCategory();

    expect(groups).toEqual({ uncategorized: expect.any(Array) });
    expect(groups.uncategorized.map((t) => t.name)).toEqual(['a', 'b', 'c']);
  });

  it('returns an empty object when there are no tags', async () => {
    await expect(service.listAllGroupedByCategory()).resolves.toEqual({});
  });

  it('propagates repository errors', async () => {
    mockTagRepo.find.mockRejectedValue(new Error('db down'));

    await expect(service.listAllGroupedByCategory()).rejects.toThrow('db down');
  });
});

describe('TagService.getSongsByTagSlug', () => {
  it('runs a single joined query filtered by slug and returns the songs', async () => {
    const songs = [{ id: 'song-1' }, { id: 'song-2' }] as Song[];
    mockQueryBuilder.getMany.mockResolvedValue(songs);

    await expect(service.getSongsByTagSlug('lo-fi')).resolves.toBe(songs);

    expect(mockSongRepo.createQueryBuilder).toHaveBeenCalledWith('song');
    expect(mockQueryBuilder.innerJoin).toHaveBeenNthCalledWith(
      1,
      'song_tags',
      'st',
      'st.songId = song.id',
    );
    expect(mockQueryBuilder.innerJoin).toHaveBeenNthCalledWith(
      2,
      'tags',
      'tag',
      'tag.id = st.tagId',
    );
    expect(mockQueryBuilder.where).toHaveBeenCalledWith('tag.slug = :slug', { slug: 'lo-fi' });
    expect(mockQueryBuilder.getMany).toHaveBeenCalledTimes(1);
  });

  it('passes the slug as a bound parameter, never interpolated', async () => {
    mockQueryBuilder.getMany.mockResolvedValue([]);
    const hostile = "x' OR '1'='1";

    await service.getSongsByTagSlug(hostile);

    const [clause, params] = mockQueryBuilder.where.mock.calls[0];
    expect(clause).not.toContain(hostile);
    expect(params).toEqual({ slug: hostile });
  });

  it('returns an empty list for an unknown slug', async () => {
    mockQueryBuilder.getMany.mockResolvedValue([]);

    await expect(service.getSongsByTagSlug('nope')).resolves.toEqual([]);
  });

  it('propagates query errors', async () => {
    mockQueryBuilder.getMany.mockRejectedValue(new Error('query failed'));

    await expect(service.getSongsByTagSlug('lo-fi')).rejects.toThrow('query failed');
  });
});

describe('TagService.addTagsToSong', () => {
  it('rejects an unknown song with a 404 before touching tags', async () => {
    mockSongRepo.findOneBy.mockResolvedValue(null);

    const call = service.addTagsToSong('missing', ['rock']);

    await expect(call).rejects.toBeInstanceOf(AppError);
    await expect(call).rejects.toMatchObject({ statusCode: 404, message: 'Song not found' });
    expect(mockSongRepo.findOneBy).toHaveBeenCalledWith({ id: 'missing' });
    expect(mockTagRepo.find).not.toHaveBeenCalled();
    expect(mockTagRepo.save).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty list', []],
    ['only blank names', ['', '   ', '\t']],
  ])('rejects %s with a 400', async (_label, names) => {
    await expect(service.addTagsToSong('song-1', names as string[])).rejects.toMatchObject({
      statusCode: 400,
      message: 'At least one tag name is required',
    });
    expect(mockTagRepo.find).not.toHaveBeenCalled();
  });

  it('normalizes, dedupes, reuses existing tags and creates missing ones', async () => {
    const rock = makeTag('rock');
    mockTagRepo.find.mockResolvedValue([rock]);

    const tags = await service.addTagsToSong(
      'song-1',
      ['Rock', ' rock ', 'Lo-Fi Hip Hop!'],
      'genre',
    );

    expect(mockTagRepo.find).toHaveBeenCalledWith({
      where: { name: In(['rock', 'lo-fi hip hop!']) },
    });
    expect(mockTagRepo.create).toHaveBeenCalledTimes(1);
    expect(mockTagRepo.create).toHaveBeenCalledWith({
      name: 'lo-fi hip hop!',
      slug: 'lo-fi-hip-hop',
      category: 'genre',
    });
    expect(tags.map((t) => t.name)).toEqual(['rock', 'lo-fi hip hop!']);
    expect(tags[0]).toBe(rock);

    expect(mockSongTagRepo.save).toHaveBeenCalledWith([
      { songId: 'song-1', tagId: 'tag-rock' },
      { songId: 'song-1', tagId: 'new-1' },
    ]);
  });

  it('does not re-link tags the song already has, but still returns them', async () => {
    const rock = makeTag('rock');
    mockTagRepo.find.mockResolvedValue([rock]);
    mockSongTagRepo.find.mockResolvedValue([{ songId: 'song-1', tagId: rock.id } as SongTag]);

    const tags = await service.addTagsToSong('song-1', ['rock', 'jazz']);

    expect(mockSongTagRepo.find).toHaveBeenCalledWith({ where: { songId: 'song-1' } });
    expect(tags.map((t) => t.name)).toEqual(['rock', 'jazz']);
    expect(mockSongTagRepo.save).toHaveBeenCalledWith([{ songId: 'song-1', tagId: 'new-1' }]);
  });

  it('skips the link insert entirely when every tag is already linked', async () => {
    const rock = makeTag('rock');
    mockTagRepo.find.mockResolvedValue([rock]);
    mockSongTagRepo.find.mockResolvedValue([{ songId: 'song-1', tagId: rock.id } as SongTag]);

    await expect(service.addTagsToSong('song-1', ['ROCK'])).resolves.toEqual([rock]);
    expect(mockSongTagRepo.save).not.toHaveBeenCalled();
  });

  it('allows exactly 10 tags on a song', async () => {
    mockSongTagRepo.find.mockResolvedValue(links('song-1', 9));

    await expect(service.addTagsToSong('song-1', ['tenth'])).resolves.toHaveLength(1);
    expect(mockSongTagRepo.save).toHaveBeenCalledTimes(1);
  });

  it('rejects an 11th tag and writes no links', async () => {
    mockSongTagRepo.find.mockResolvedValue(links('song-1', 9));

    await expect(service.addTagsToSong('song-1', ['tenth', 'eleventh'])).rejects.toMatchObject({
      statusCode: 400,
      message: 'A song may have at most 10 tags',
    });
    expect(mockSongTagRepo.save).not.toHaveBeenCalled();
  });

  it('counts only genuinely new links against the limit', async () => {
    const existing = links('song-1', 10);
    const linked = makeTag('already', { id: existing[0].tagId });
    mockSongTagRepo.find.mockResolvedValue(existing);
    mockTagRepo.find.mockResolvedValue([linked]);

    await expect(service.addTagsToSong('song-1', ['already'])).resolves.toEqual([linked]);
    expect(mockSongTagRepo.save).not.toHaveBeenCalled();
  });

  it('propagates a failure while creating a tag', async () => {
    mockTagRepo.save.mockRejectedValue(new Error('unique violation'));

    await expect(service.addTagsToSong('song-1', ['new'])).rejects.toThrow('unique violation');
    expect(mockSongTagRepo.save).not.toHaveBeenCalled();
  });

  it('propagates a failure while linking tags', async () => {
    mockSongTagRepo.save.mockRejectedValue(new Error('fk violation'));

    await expect(service.addTagsToSong('song-1', ['new'])).rejects.toThrow('fk violation');
  });
});
