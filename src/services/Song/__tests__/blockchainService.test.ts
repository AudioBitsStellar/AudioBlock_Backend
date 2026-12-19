jest.mock('../../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import logger from '../../../config/logger';
import { sendToBlockchain } from '../blockchainService';
import { AppError } from '../../../errors/AppError';

describe('sendToBlockchain', () => {
  let consoleSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleSpy.mockRestore();
  });

  it('logs the registration through the structured logger and resolves', async () => {
    await expect(sendToBlockchain('artist-1', 'bafy-cid')).resolves.toBeUndefined();

    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      { artistId: 'artist-1', metadataCid: 'bafy-cid' },
      'Blockchain: registering metadata CID',
    );
  });

  it('never writes to console', async () => {
    await sendToBlockchain('artist-1', 'bafy-cid');

    expect(consoleSpy).not.toHaveBeenCalled();
  });

  it('trims surrounding whitespace before logging', async () => {
    await sendToBlockchain('  artist-1 ', '\tbafy-cid\n');

    expect(logger.info).toHaveBeenCalledWith(
      { artistId: 'artist-1', metadataCid: 'bafy-cid' },
      expect.any(String),
    );
  });

  it.each([
    ['empty artistId', '', 'bafy-cid', 'artistId is required'],
    ['whitespace artistId', '   ', 'bafy-cid', 'artistId is required'],
    ['empty metadataCid', 'artist-1', '', 'metadataCid is required'],
    ['whitespace metadataCid', 'artist-1', '  ', 'metadataCid is required'],
  ])('rejects %s with a validation error', async (_label, artistId, cid, message) => {
    const call = sendToBlockchain(artistId, cid);

    await expect(call).rejects.toBeInstanceOf(AppError);
    await expect(call).rejects.toMatchObject({ statusCode: 400, message });
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('rejects non-string input instead of throwing a TypeError', async () => {
    await expect(
      sendToBlockchain(undefined as unknown as string, 'bafy-cid'),
    ).rejects.toMatchObject({ statusCode: 400, message: 'artistId is required' });
  });

  it('propagates a logger failure to the caller', async () => {
    (logger.info as jest.Mock).mockImplementationOnce(() => {
      throw new Error('log sink down');
    });

    await expect(sendToBlockchain('artist-1', 'bafy-cid')).rejects.toThrow('log sink down');
  });
});
