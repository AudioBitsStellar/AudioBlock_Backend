import logger from '../../config/logger';
import { AppError } from '../../errors/AppError';

/**
 * Register a song's metadata CID on-chain for an artist.
 *
 * The on-chain call is not wired up yet; today this validates its inputs and
 * records the request through the structured logger.
 *
 * @throws AppError (validation) when `artistId` or `metadataCid` is empty.
 */
export async function sendToBlockchain(artistId: string, metadataCid: string): Promise<void> {
  const artist = typeof artistId === 'string' ? artistId.trim() : '';
  const cid = typeof metadataCid === 'string' ? metadataCid.trim() : '';
  if (!artist) throw AppError.validation('artistId is required');
  if (!cid) throw AppError.validation('metadataCid is required');

  logger.info({ artistId: artist, metadataCid: cid }, 'Blockchain: registering metadata CID');
  // Example: await dynamic.wallet.sendTransaction({...})
}
