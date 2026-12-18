const mockGetRepository = jest.fn();
const mockFind = jest.fn();
const mockSave = jest.fn();

jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { getRepository: mockGetRepository },
}));
jest.mock('../../config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { ReleaseStatus } from '../../entities/Release';
import { runScheduledReleasePublishJob } from '../ScheduledReleasePublishJob';

describe('runScheduledReleasePublishJob', () => {
  const scheduledAt = new Date('2026-12-17T10:00:00.000Z');
  let releases: Array<{
    id: string;
    status: ReleaseStatus;
    scheduledAt: Date;
    publishedAt: Date | null;
  }>;
  let failedSaveIds: Set<string>;

  beforeEach(() => {
    releases = [
      { id: 'release-1', status: ReleaseStatus.SCHEDULED, scheduledAt, publishedAt: null },
      {
        id: 'release-future',
        status: ReleaseStatus.SCHEDULED,
        scheduledAt: new Date('2026-12-18T10:00:00.000Z'),
        publishedAt: null,
      },
    ];
    failedSaveIds = new Set();
    mockFind.mockReset().mockImplementation(async ({ where }: any) => {
      const cutoff = where.scheduledAt._value as Date;
      return releases
        .filter((release) => release.status === where.status && release.scheduledAt <= cutoff)
        .map((release) => ({ ...release }));
    });
    mockSave.mockReset().mockImplementation(async (release: (typeof releases)[number]) => {
      if (failedSaveIds.has(release.id)) {
        failedSaveIds.delete(release.id);
        throw new Error('release save failed');
      }

      releases = releases.map((persisted) =>
        persisted.id === release.id ? { ...release } : persisted,
      );
      return release;
    });
    mockGetRepository.mockReset().mockReturnValue({ find: mockFind, save: mockSave });
  });

  it('returns the number of releases published and forwards the reference time', async () => {
    const asOf = new Date('2026-12-17T12:00:00.000Z');

    await expect(runScheduledReleasePublishJob(asOf)).resolves.toBe(1);
    expect(mockFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: ReleaseStatus.SCHEDULED }),
      }),
    );
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('does not publish the same release twice when the job is rerun', async () => {
    await expect(runScheduledReleasePublishJob(new Date('2026-12-17T12:00:00.000Z'))).resolves.toBe(
      1,
    );
    await expect(runScheduledReleasePublishJob(new Date('2026-12-17T12:00:00.000Z'))).resolves.toBe(
      0,
    );
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(releases.find((release) => release.id === 'release-future')?.status).toBe(
      ReleaseStatus.SCHEDULED,
    );
  });

  it('propagates a partial save failure and processes only the uncommitted release on retry', async () => {
    releases.push({
      id: 'release-2',
      status: ReleaseStatus.SCHEDULED,
      scheduledAt,
      publishedAt: null,
    });
    failedSaveIds.add('release-2');

    await expect(
      runScheduledReleasePublishJob(new Date('2026-12-17T12:00:00.000Z')),
    ).rejects.toThrow('release save failed');
    expect(releases.find((release) => release.id === 'release-1')?.status).toBe(
      ReleaseStatus.PUBLISHED,
    );
    expect(releases.find((release) => release.id === 'release-2')?.status).toBe(
      ReleaseStatus.SCHEDULED,
    );

    await expect(runScheduledReleasePublishJob(new Date('2026-12-17T12:00:00.000Z'))).resolves.toBe(
      1,
    );
    expect(releases.find((release) => release.id === 'release-1')?.status).toBe(
      ReleaseStatus.PUBLISHED,
    );
    expect(releases.find((release) => release.id === 'release-2')?.status).toBe(
      ReleaseStatus.PUBLISHED,
    );
    expect(mockSave).toHaveBeenCalledTimes(3);
  });
});
