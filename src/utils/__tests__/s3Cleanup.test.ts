import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { s3 } from '../../config/s3';
import { deleteS3Objects, deleteS3Prefix, s3KeyFromUrl } from '../s3Cleanup';

jest.mock('../../config/s3', () => ({ s3: { send: jest.fn() } }));

const BUCKET = 'test-bucket';
const send = s3.send as jest.Mock;
const originalBucket = process.env.AWS_BUCKET_NAME;

const sent = (type: typeof ListObjectsV2Command | typeof DeleteObjectsCommand) =>
  send.mock.calls.map(([command]) => command).filter((command) => command instanceof type);

/** Serves the given listing pages in order; deletes succeed. */
function mockPages(...pages: object[]) {
  send.mockImplementation(async (command) =>
    command instanceof ListObjectsV2Command ? pages.shift() : {},
  );
}

beforeEach(() => {
  send.mockReset();
  process.env.AWS_BUCKET_NAME = BUCKET;
});

afterAll(() => {
  if (originalBucket === undefined) delete process.env.AWS_BUCKET_NAME;
  else process.env.AWS_BUCKET_NAME = originalBucket;
});

describe('s3KeyFromUrl (#1159)', () => {
  it.each([
    ['global host', `https://${BUCKET}.s3.amazonaws.com/covers/a.png`, 'covers/a.png'],
    ['regional host', `https://${BUCKET}.s3.eu-west-1.amazonaws.com/covers/a.png`, 'covers/a.png'],
    ['encoded key', `https://${BUCKET}.s3.amazonaws.com/covers/my%20art.png`, 'covers/my art.png'],
    ['query string', `https://${BUCKET}.s3.amazonaws.com/a.png?X-Amz-Expires=60`, 'a.png'],
  ])('extracts the key from a URL with %s', (_case, url, key) => {
    expect(s3KeyFromUrl(url)).toBe(key);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an empty string', ''],
    ['a non-URL string', 'not a url'],
    ['a malformed percent-escape', `https://${BUCKET}.s3.amazonaws.com/%E0%A4%A`],
    ['a bucket root URL', `https://${BUCKET}.s3.amazonaws.com/`],
    ['an IPFS gateway URL', 'https://gateway.pinata.cloud/ipfs/QmHash'],
    ['another bucket', 'https://other-bucket.s3.amazonaws.com/a.png'],
    ['a path-style URL', `https://s3.amazonaws.com/${BUCKET}/a.png`],
  ])('returns null for %s', (_case, url) => {
    expect(s3KeyFromUrl(url)).toBeNull();
  });

  it('returns null when no bucket is configured', () => {
    delete process.env.AWS_BUCKET_NAME;
    expect(s3KeyFromUrl(`https://${BUCKET}.s3.amazonaws.com/a.png`)).toBeNull();
  });
});

describe('deleteS3Objects (#1159)', () => {
  it('deletes every key in a single request', async () => {
    send.mockResolvedValue({});
    await deleteS3Objects(['a.png', 'b.png']);

    expect(send).toHaveBeenCalledTimes(1);
    expect(sent(DeleteObjectsCommand)[0].input).toEqual({
      Bucket: BUCKET,
      Delete: { Objects: [{ Key: 'a.png' }, { Key: 'b.png' }] },
    });
  });

  it('does not call S3 for an empty list', async () => {
    await deleteS3Objects([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('propagates S3 errors', async () => {
    send.mockRejectedValue(new Error('AccessDenied'));
    await expect(deleteS3Objects(['a.png'])).rejects.toThrow('AccessDenied');
  });
});

describe('deleteS3Prefix (#1159)', () => {
  it('follows continuation tokens and deletes each page', async () => {
    mockPages(
      { Contents: [{ Key: 'hls/1' }], IsTruncated: true, NextContinuationToken: 'page-2' },
      { Contents: [{ Key: 'hls/2' }, { Key: 'hls/3' }], IsTruncated: false },
    );
    await deleteS3Prefix('hls/');

    expect(sent(ListObjectsV2Command).map((command) => command.input)).toEqual([
      { Bucket: BUCKET, Prefix: 'hls/', ContinuationToken: undefined },
      { Bucket: BUCKET, Prefix: 'hls/', ContinuationToken: 'page-2' },
    ]);
    expect(sent(DeleteObjectsCommand).map((command) => command.input.Delete.Objects)).toEqual([
      [{ Key: 'hls/1' }],
      [{ Key: 'hls/2' }, { Key: 'hls/3' }],
    ]);
  });

  it.each([
    ['Contents is missing', {}],
    ['Contents is empty', { Contents: [] }],
  ])('deletes nothing when %s', async (_case, page) => {
    mockPages(page);
    await deleteS3Prefix('missing/');

    expect(send).toHaveBeenCalledTimes(1);
    expect(sent(DeleteObjectsCommand)).toHaveLength(0);
  });

  it('stops when a truncated page has no continuation token', async () => {
    mockPages({ Contents: [{ Key: 'hls/1' }], IsTruncated: true });
    await deleteS3Prefix('hls/');
    expect(sent(ListObjectsV2Command)).toHaveLength(1);
  });
});

describe('deleteS3Prefix errors (#1159)', () => {
  it('propagates listing errors without deleting', async () => {
    send.mockRejectedValue(new Error('NoSuchBucket'));
    await expect(deleteS3Prefix('hls/')).rejects.toThrow('NoSuchBucket');
    expect(sent(DeleteObjectsCommand)).toHaveLength(0);
  });

  it('stops paginating when a delete fails', async () => {
    send
      .mockResolvedValueOnce({
        Contents: [{ Key: 'hls/1' }],
        IsTruncated: true,
        NextContinuationToken: 'page-2',
      })
      .mockRejectedValueOnce(new Error('SlowDown'));
    await expect(deleteS3Prefix('hls/')).rejects.toThrow('SlowDown');
    expect(send).toHaveBeenCalledTimes(2);
  });
});
