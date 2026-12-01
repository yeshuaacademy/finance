export type ReconciliationStatus = 'loading' | 'unavailable' | 'missing' | 'blocked' | 'ready' | 'closed';

export function readReconciliationStatus(data: unknown, monthKey: string): ReconciliationStatus {
  if (!data || typeof data !== 'object' || !('month' in data) || data.month !== monthKey
    || !('periods' in data) || !Array.isArray(data.periods)) return 'unavailable';

  const periods: unknown[] = data.periods;
  if (!periods.length) return 'missing';

  const statuses = periods.map((period) => {
    if (!period || typeof period !== 'object' || !('isClosed' in period)) return null;
    if (period.isClosed === true) return 'closed';
    if (period.isClosed !== false || !('preview' in period)) return null;
    const preview = period.preview;
    if (!preview || typeof preview !== 'object' || !('closeEligible' in preview)) return null;
    if (preview.closeEligible === true) return 'ready';
    return preview.closeEligible === false ? 'blocked' : null;
  });

  if (statuses.includes(null)) return 'unavailable';
  if (statuses.every((status) => status === 'closed')) return 'closed';
  return statuses.includes('blocked') ? 'blocked' : 'ready';
}

export type MonthlyCloseStep = 'import' | 'review' | 'reconcile' | 'report';

export function getMonthlyCloseStep({
  transactionCount, reviewCount, reconciliation,
}: {
  transactionCount: number;
  reviewCount: number;
  reconciliation: ReconciliationStatus;
}): MonthlyCloseStep | null {
  if (reviewCount > 0) return 'review';
  if (reconciliation === 'loading') return null;
  if (reconciliation === 'closed') return 'report';
  if (reconciliation === 'ready' || reconciliation === 'blocked') return 'reconcile';
  return transactionCount === 0 && reconciliation === 'missing' ? 'import' : 'reconcile';
}

export function parseLedgerPeriod(value: unknown): string | undefined {
  return typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) ? value : undefined;
}
