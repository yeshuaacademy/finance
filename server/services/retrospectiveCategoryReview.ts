import { createHash } from 'node:crypto';

export type Dimensions = { projectId: string; typeId: string; categoryId: string };

export type CurrentHistoricalBooking = {
  workspaceId: string;
  transactionId: string;
  bookingId: string;
  bookingEvidenceHash: string;
  dimensions: Dimensions;
  accountId: string | null;
  counterpartyIban: string | null;
  direction: 'credit' | 'debit';
  amountMinor: bigint;
  description: string;
  paymentPurpose: string | null;
  date: string;
  locked: boolean;
};

export type ConfirmedCorrection = {
  workspaceId: string;
  sourceTransactionId: string;
  currentBookingId: string;
  decisionId: string;
  evidenceHash: string;
  action: 'CHANGE_BOOKING' | 'ASSIGN_MANUALLY' | 'REMOVE_BOOKING' | 'ACCEPT_SUGGESTION';
  confirmedBy: string;
  before: Dimensions;
  after: Dimensions;
};

const normalize = (value: string | null) => (value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const same = (left: Dimensions, right: Dimensions) =>
  left.projectId === right.projectId && left.typeId === right.typeId && left.categoryId === right.categoryId;
const complete = (item: Dimensions) => Boolean(item.projectId.trim() && item.typeId.trim() && item.categoryId.trim());
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fingerprint(row: CurrentHistoricalBooking): string | null {
  const account = row.accountId?.trim();
  const iban = (row.counterpartyIban ?? '').replace(/\s/gu, '').toUpperCase();
  const description = normalize(row.description);
  const purpose = normalize(row.paymentPurpose);
  // A reused vendor name alone is not evidence that two bookings represent the
  // same purpose. Require exact account, direction, amount, counterparty and text.
  if (!account || !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban) ||
      !description || !purpose || row.amountMinor <= 0n) return null;
  return hash([account, iban, row.direction, row.amountMinor.toString(), description, purpose]);
}

export type RetroCategoryCandidate = {
  transactionId: string;
  currentBookingId: string;
  currentBookingEvidenceHash: string;
  date: string;
  amountMinor: string;
  direction: CurrentHistoricalBooking['direction'];
  before: Dimensions;
  proposed: Dimensions;
  sourceDecisionIds: string[];
  sourceEvidenceHashes: string[];
  disposition: 'REVIEW' | 'LOCKED_REOPEN_REQUIRED';
};

/**
 * Plan only. Read persisted, current in-scope bookings and owner-confirmed
 * change decisions before invoking. No update, no booking creation, no period
 * re-open. Apply would require exact plan approval plus all existing guards.
 */
export function planRetrospectiveCategoryReview(input: {
  workspaceId: string;
  currentBookings: CurrentHistoricalBooking[];
  confirmedCorrections: ConfirmedCorrection[];
}) {
  if (!input.workspaceId.trim()) throw new Error('Review workspace required');
  const current = new Map<string, CurrentHistoricalBooking>();
  const byFingerprint = new Map<string, CurrentHistoricalBooking[]>();
  for (const row of input.currentBookings) {
    if (row.workspaceId !== input.workspaceId) continue;
    if (current.has(row.transactionId)) throw new Error('Duplicate current transaction');
    if (!row.bookingId || !row.bookingEvidenceHash || !complete(row.dimensions) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(Date.parse(row.date))) continue;
    current.set(row.transactionId, row);
    const key = fingerprint(row);
    if (key) byFingerprint.set(key, [...(byFingerprint.get(key) ?? []), row]);
  }
  const sources = new Map<string, ConfirmedCorrection[]>();
  for (const correction of input.confirmedCorrections) {
    if (correction.workspaceId !== input.workspaceId || correction.action !== 'CHANGE_BOOKING' ||
        !correction.confirmedBy.trim() || !correction.decisionId || !correction.evidenceHash ||
        !complete(correction.before) || !complete(correction.after) || same(correction.before, correction.after)) continue;
    const source = current.get(correction.sourceTransactionId);
    if (!source || source.bookingId !== correction.currentBookingId || !same(source.dimensions, correction.after)) continue;
    const key = fingerprint(source);
    if (!key) continue;
    const matches = sources.get(key) ?? [];
    if (!matches.some((row) => row.decisionId === correction.decisionId)) {
      sources.set(key, [...matches, correction]);
    }
  }

  const candidates: RetroCategoryCandidate[] = [];
  let conflictingGroups = 0;
  for (const [key, decisions] of sources) {
    const [one] = decisions;
    const rows = byFingerprint.get(key) ?? [];
    if (decisions.some((d) => !same(d.after, one.after) || !same(d.before, one.before)) ||
        rows.some((r) => !same(r.dimensions, one.after) && !same(r.dimensions, one.before))) {
      conflictingGroups++;
      continue;
    }
    const orderedDecisions = [...decisions].sort((a, b) => a.decisionId.localeCompare(b.decisionId));
    const sourceDecisionIds = orderedDecisions.map((d) => d.decisionId);
    const sourceEvidenceHashes = orderedDecisions.map((d) => d.evidenceHash);
    for (const row of rows) {
      if (!same(row.dimensions, one.before)) continue;
      const hasLaterCorrection = decisions.some((decision) => {
        const correctionRow = current.get(decision.sourceTransactionId);
        return correctionRow !== undefined && correctionRow.date > row.date;
      });
      if (!hasLaterCorrection) continue;
      candidates.push({
        transactionId: row.transactionId,
        currentBookingId: row.bookingId,
        currentBookingEvidenceHash: row.bookingEvidenceHash,
        date: row.date,
        amountMinor: row.amountMinor.toString(),
        direction: row.direction,
        before: row.dimensions,
        proposed: one.after,
        sourceDecisionIds,
        sourceEvidenceHashes,
        disposition: row.locked ? 'LOCKED_REOPEN_REQUIRED' : 'REVIEW',
      });
    }
  }
  candidates.sort((a, b) => a.date.localeCompare(b.date) || a.transactionId.localeCompare(b.transactionId));
  const affected = candidates.reduce((totals, r) => ({
    ...totals, [r.direction]: totals[r.direction] + BigInt(r.amountMinor),
  }), { credit: 0n, debit: 0n });
  return {
    planHash: hash(['retro-category-review-v1', input.workspaceId, candidates]),
    candidates,
    conflictingGroups,
    affectedCreditMinor: affected.credit.toString(),
    affectedDebitMinor: affected.debit.toString(),
    bankMovementDeltaMinor: '0',
    writesPerformed: false as const,
  };
}
