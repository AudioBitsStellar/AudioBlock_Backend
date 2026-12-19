import { toRoyaltyReconciliationReport } from '../RoyaltyReconciliationReport';
import type { RoyaltyReconciliationResult } from '../RoyaltyPayoutService';
import type { RoyaltyPayout, RoyaltySplit } from '../../entities/RoyaltyPayout';

const RAN_AT = new Date('2026-12-01T00:00:00.000Z');

function payout(saleEventId: string, expectedSplits: RoyaltySplit[]): RoyaltyPayout {
  return { id: `payout-${saleEventId}`, saleEventId, expectedSplits } as RoyaltyPayout;
}

function split(
  recipientPublicKey: string,
  expectedAmount: string,
  actualAmount?: string,
): RoyaltySplit {
  return { recipientPublicKey, shareBps: 5000, expectedAmount, actualAmount };
}

function result(
  reconciled: RoyaltyPayout[],
  discrepancies: RoyaltyPayout[],
): RoyaltyReconciliationResult {
  return { reconciled, discrepancies };
}

describe('toRoyaltyReconciliationReport', () => {
  it('passes when every payout reconciled', () => {
    const report = toRoyaltyReconciliationReport(
      result([payout('sale-1', [split('GA', '50', '50')]), payout('sale-2', [])], []),
      RAN_AT,
    );

    expect(report).toEqual({
      ranAt: '2026-12-01T00:00:00.000Z',
      checked: 2,
      reconciled: 2,
      discrepancies: [],
      passed: true,
    });
  });

  it('passes for an empty run', () => {
    expect(toRoyaltyReconciliationReport(result([], []), RAN_AT)).toEqual({
      ranAt: RAN_AT.toISOString(),
      checked: 0,
      reconciled: 0,
      discrepancies: [],
      passed: true,
    });
  });

  it('flattens only the mismatching splits of a discrepant payout', () => {
    const report = toRoyaltyReconciliationReport(
      result(
        [payout('sale-ok', [split('GA', '10', '10')])],
        [payout('sale-bad', [split('GA', '70', '70'), split('GB', '30', '29')])],
      ),
      RAN_AT,
    );

    expect(report.checked).toBe(2);
    expect(report.reconciled).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.discrepancies).toEqual([
      {
        saleEventId: 'sale-bad',
        recipientPublicKey: 'GB',
        expectedAmount: '30',
        actualAmount: '29',
      },
    ]);
  });

  it('reports a missing on-chain transfer as actualAmount null', () => {
    const report = toRoyaltyReconciliationReport(
      result([], [payout('sale-1', [split('GA', '100')])]),
      RAN_AT,
    );

    expect(report.discrepancies).toEqual([
      {
        saleEventId: 'sale-1',
        recipientPublicKey: 'GA',
        expectedAmount: '100',
        actualAmount: null,
      },
    ]);
    expect(report.passed).toBe(false);
  });

  it('keeps recipient order across several discrepant payouts', () => {
    const report = toRoyaltyReconciliationReport(
      result(
        [],
        [
          payout('sale-1', [split('GA', '1', '2'), split('GB', '3')]),
          payout('sale-2', [split('GC', '5', '4')]),
        ],
      ),
      RAN_AT,
    );

    expect(report.discrepancies.map((d) => `${d.saleEventId}/${d.recipientPublicKey}`)).toEqual([
      'sale-1/GA',
      'sale-1/GB',
      'sale-2/GC',
    ]);
    expect(report.checked).toBe(2);
    expect(report.reconciled).toBe(0);
  });

  it('compares amounts as exact strings, so "10" and "10.0" disagree', () => {
    const report = toRoyaltyReconciliationReport(
      result([], [payout('sale-1', [split('GA', '10', '10.0')])]),
      RAN_AT,
    );

    expect(report.discrepancies).toHaveLength(1);
  });

  it('passes when a payout is flagged discrepant but every split now matches', () => {
    const report = toRoyaltyReconciliationReport(
      result([], [payout('sale-1', [split('GA', '10', '10')])]),
      RAN_AT,
    );

    expect(report.checked).toBe(1);
    expect(report.reconciled).toBe(0);
    expect(report.discrepancies).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('defaults ranAt to the current time', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-02T03:04:05.000Z'));
    try {
      expect(toRoyaltyReconciliationReport(result([], [])).ranAt).toBe('2027-01-02T03:04:05.000Z');
    } finally {
      jest.useRealTimers();
    }
  });

  it('throws on an invalid ranAt date instead of emitting a bad timestamp', () => {
    expect(() => toRoyaltyReconciliationReport(result([], []), new Date('nope'))).toThrow(
      RangeError,
    );
  });

  it('does not mutate the input result', () => {
    const input = result([], [payout('sale-1', [split('GA', '10', '9')])]);
    const snapshot = JSON.parse(JSON.stringify(input));

    toRoyaltyReconciliationReport(input, RAN_AT);

    expect(input).toEqual(snapshot);
  });
});
