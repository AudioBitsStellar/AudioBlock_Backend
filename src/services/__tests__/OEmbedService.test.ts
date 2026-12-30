const mockGetSongEmbed = jest.fn();
const mockGetAlbumEmbed = jest.fn();

jest.mock('../EmbedService', () => ({
  EmbedService: jest.fn().mockImplementation(() => ({
    getSongEmbed: (...args: unknown[]) => mockGetSongEmbed(...args),
    getAlbumEmbed: (...args: unknown[]) => mockGetAlbumEmbed(...args),
  })),
}));

import { AppError } from '../../errors/AppError';
import { OEmbedService } from '../OEmbedService';

const originalAppUrl = process.env.APP_URL;
const originalFrontendUrls = process.env.FRONTEND_URLS;

function makeEmbedData(overrides: Record<string, unknown> = {}) {
  return {
    title: 'A "bright" <song> & more',
    artist: { id: 'artist/1', name: 'Artist Name', username: 'artist' },
    coverArtPath: 'https://cdn.example/cover.png',
    ...overrides,
  };
}

let service: OEmbedService;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.APP_URL = 'https://audio.example';
  process.env.FRONTEND_URLS = 'https://www.audio.example, invalid url';
  mockGetSongEmbed.mockResolvedValue(makeEmbedData());
  mockGetAlbumEmbed.mockResolvedValue(makeEmbedData({ title: 'Album' }));
  service = new OEmbedService();
});

afterAll(() => {
  if (originalAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalAppUrl;
  if (originalFrontendUrls === undefined) delete process.env.FRONTEND_URLS;
  else process.env.FRONTEND_URLS = originalFrontendUrls;
});

describe('OEmbedService.getOEmbed', () => {
  it('creates a song response, caps dimensions, and safely escapes iframe attributes', async () => {
    const response = await service.getOEmbed({
      url: 'https://audio.example/song/song-1',
      maxwidth: '300',
      maxheight: '1000',
    });

    expect(mockGetSongEmbed).toHaveBeenCalledWith('song-1');
    expect(response).toMatchObject({
      version: '1.0',
      type: 'rich',
      provider_name: 'AudioBlocks',
      provider_url: 'https://audio.example',
      title: 'A "bright" <song> & more',
      author_name: 'Artist Name',
      author_url: 'https://audio.example/artist/artist%2F1',
      width: 300,
      height: 180,
    });
    expect(response.html).toContain(
      'src="https://audio.example/embed/song/song-1" width="300" height="180"',
    );
    expect(response.html).toContain('title="A &quot;bright&quot; &lt;song> &amp; more"');
  });

  it('supports albums and uses username when the artist has no name', async () => {
    mockGetAlbumEmbed.mockResolvedValue(
      makeEmbedData({ title: 'Album title', artist: { id: 'artist-2', name: '', username: 'dj' } }),
    );

    const response = await service.getOEmbed({ url: 'https://audio.example/album/album%201' });

    expect(mockGetAlbumEmbed).toHaveBeenCalledWith('album 1');
    expect(response).toMatchObject({
      title: 'Album title',
      author_name: 'dj',
      width: 480,
      height: 400,
    });
    expect(response.html).toContain('/embed/album/album%201');
  });

  it('uses default dimensions for non-positive or non-string size options', async () => {
    const response = await service.getOEmbed({
      url: 'https://audio.example/song/song-1',
      maxwidth: '0',
      maxheight: 20,
    });

    expect(response).toMatchObject({ width: 480, height: 180 });
  });

  it('rejects unsupported formats and invalid resource urls before requesting embeds', async () => {
    await expect(
      service.getOEmbed({ url: 'https://audio.example/song/song-1', format: 'xml' }),
    ).rejects.toMatchObject({ statusCode: 501 });
    await expect(service.getOEmbed({ url: 'not a url' })).rejects.toBeInstanceOf(AppError);
    await expect(
      service.getOEmbed({ url: 'https://foreign.example/song/song-1' }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      service.getOEmbed({ url: 'https://audio.example/artist/artist-1' }),
    ).rejects.toThrow('URL does not point to a song or album');
    expect(mockGetSongEmbed).not.toHaveBeenCalled();
    expect(mockGetAlbumEmbed).not.toHaveBeenCalled();
  });

  it('propagates errors from the selected embed provider', async () => {
    mockGetSongEmbed.mockRejectedValue(new Error('embed unavailable'));

    await expect(service.getOEmbed({ url: 'https://audio.example/song/song-1' })).rejects.toThrow(
      'embed unavailable',
    );
  });
});

describe('OEmbedService.parseResourceUrl', () => {
  const parseResourceUrl = (raw?: string) =>
    (service as any).parseResourceUrl(raw) as {
      origin: string;
      kind: 'song' | 'album';
      id: string;
    };

  it('accepts a configured frontend host and decodes the resource id', () => {
    expect(parseResourceUrl('https://www.audio.example/song/id%20with%20space/')).toEqual({
      origin: 'https://www.audio.example',
      kind: 'song',
      id: 'id with space',
    });
  });

  it.each([
    ['missing url', undefined],
    ['wrong route shape', 'https://audio.example/song/id/extra'],
    ['unsupported scheme', 'ftp://audio.example/song/id'],
  ])('rejects %s', (_label, url) => {
    expect(() => parseResourceUrl(url)).toThrow(AppError);
  });
});
