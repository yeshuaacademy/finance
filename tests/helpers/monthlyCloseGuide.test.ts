import { describe, expect, it } from 'vitest';
import { getMonthlyCloseStep, parseLedgerPeriod, readReconciliationStatus } from '@/helpers/monthly-close-guide';

describe('monthly close guide', () => {
  const monthKey = '2026-11';
  const reconcile = (periods: unknown[]) => readReconciliationStatus({ month: monthKey, periods }, monthKey);

  it('distinguishes no statements, no connection, and checked or closed statements', () => {
    expect(reconcile([])).toBe('missing');
    expect(reconcile([{ preview: { status: 'CLOSED' } }])).toBe('unavailable');
    expect(readReconciliationStatus({ month: '2026-10', periods: [] }, monthKey)).toBe('unavailable');
    expect(reconcile([{ isClosed: true }, { isClosed: false, preview: { closeEligible: true } }])).toBe('ready');
    expect(reconcile([{ isClosed: true }, { isClosed: false, preview: { status: 'CLOSED', closeEligible: false } }])).toBe('blocked');
    expect(reconcile([{ isClosed: true }, { isClosed: true }])).toBe('closed');
  });

  it('shows the next confirmed task without implying the report has been approved or sent', () => {
    expect(getMonthlyCloseStep({ transactionCount: 0, reviewCount: 0, reconciliation: 'loading' })).toBeNull();
    expect(getMonthlyCloseStep({ transactionCount: 0, reviewCount: 0, reconciliation: 'missing' })).toBe('import');
    expect(getMonthlyCloseStep({ transactionCount: 3, reviewCount: 1, reconciliation: 'closed' })).toBe('review');
    expect(getMonthlyCloseStep({ transactionCount: 3, reviewCount: 0, reconciliation: 'unavailable' })).toBe('reconcile');
    expect(getMonthlyCloseStep({ transactionCount: 3, reviewCount: 0, reconciliation: 'ready' })).toBe('reconcile');
    expect(getMonthlyCloseStep({ transactionCount: 3, reviewCount: 0, reconciliation: 'closed' })).toBe('report');
  });

  it('accepts a calendar month and rejects malformed or duplicated deep-link input', () => {
    expect(parseLedgerPeriod(monthKey)).toBe(monthKey);
    for (const invalid of ['2026-0', '2026-00', '2026-13', '2026-01-01', ['2026-01'], undefined]) {
      expect(parseLedgerPeriod(invalid)).toBeUndefined();
    }
  });
});
