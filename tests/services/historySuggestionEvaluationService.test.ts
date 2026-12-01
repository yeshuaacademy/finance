import { describe, expect, it, vi } from 'vitest';
import {
  evaluateHistorySuggestions,
  evaluateHistorySuggestionsForUser,
  type HistoryEvaluationBooking,
} from '../../server/services/historySuggestionEvaluationService';

const booking = (
  transactionId: string,
  date: string,
  triple: [string, string, string],
  overrides: Partial<HistoryEvaluationBooking> = {},
): HistoryEvaluationBooking => ({
  transactionId,
  date: new Date(date),
  accountId: 'account-1',
  direction: 'credit',
  amountMinor: 5000n,
  counterparty: 'Stichting Alpha',
  counterpartyIban: 'NL11BANK0123456789',
  description: 'Maandelijkse gift',
  paymentPurpose: 'Gift YA',
  bookingId: `booking-${transactionId}`,
  projectId: triple[0],
  transactionTypeId: triple[1],
  categoryId: triple[2],
  bookingEvidenceHash: `hash-${transactionId}`,
  ...overrides,
});

describe('history suggestion evaluation service', () => {
  it('evaluates chronological history without future leakage', () => {
    const samples = [
      booking('tx-1', '2024-01-01T00:00:00.000Z', ['project-ya', 'type-gift', 'category-gifts']),
      booking('tx-2', '2025-01-01T00:00:00.000Z', ['project-ya', 'type-gift', 'category-gifts']),
      booking('tx-3', '2026-01-01T00:00:00.000Z', ['project-ya', 'type-gift', 'category-gifts']),
    ];

    const result = evaluateHistorySuggestions(samples, { mode: 'chronological' });

    expect(result).toMatchObject({
      mode: 'chronological',
      sampleCount: 3,
      coveredCount: 2,
      uncoveredCount: 1,
      coverageBasisPoints: 6667,
      topOneCorrectCount: 2,
      topOneAccuracyBasisPoints: 10000,
      topThreeCorrectCount: 2,
      topThreeAccuracyBasisPoints: 10000,
      safeguards: {
        futureEvidenceExcluded: true,
        createsCategorizationSuggestion: false,
        createsTransactionBooking: false,
        mutatesBankFacts: false,
      },
    });
    expect(result.confidenceCalibration.EXACT_FALLBACK).toEqual({
      predictions: 2,
      correctTopOne: 2,
      accuracyBasisPoints: 10000,
    });
  });

  it('allows same-day leave-one-out peers while still excluding future dates', () => {
    const samples = [
      booking('tx-a', '2025-01-01T00:00:00.000Z', ['project-ya', 'type-gift', 'category-gifts']),
      booking('tx-b', '2025-01-01T00:00:00.000Z', ['project-ya', 'type-gift', 'category-gifts']),
      booking('tx-future', '2026-01-01T00:00:00.000Z', ['project-future', 'type-future', 'category-future'], {
        counterparty: 'Future only',
        counterpartyIban: 'NL99BANK9999999999',
        description: 'Future evidence',
        paymentPurpose: 'Future',
      }),
    ];

    const result = evaluateHistorySuggestions(samples, { mode: 'leave-one-out' });

    expect(result.mode).toBe('leave-one-out');
    expect(result.coveredCount).toBe(3);
    expect(result.uncoveredCount).toBe(0);
    expect(result.topOneCorrectCount).toBe(2);
    expect(result.matcherBreakdown.NORMALIZED_HISTORY).toEqual({
      predictions: 2,
      correctTopOne: 2,
      accuracyBasisPoints: 10000,
    });
  });

  it('reports measured mistakes rather than inflating confidence', () => {
    const samples = [
      booking('tx-1', '2024-01-01T00:00:00.000Z', ['project-a', 'type-a', 'category-a']),
      booking('tx-2', '2025-01-01T00:00:00.000Z', ['project-b', 'type-b', 'category-b']),
    ];

    const result = evaluateHistorySuggestions(samples, { mode: 'chronological' });

    expect(result.coveredCount).toBe(1);
    expect(result.topOneCorrectCount).toBe(0);
    expect(result.topOneAccuracyBasisPoints).toBe(0);
    expect(result.topThreeCorrectCount).toBe(0);
    expect(Object.values(result.confidenceCalibration)).toEqual([
      expect.objectContaining({ predictions: 1, correctTopOne: 0, accuracyBasisPoints: 0 }),
    ]);
  });

  it('cannot train on same-day or late-approved bookings in chronological mode', () => {
    const expected: [string, string, string] = ['project-a', 'type-a', 'category-a'];
    const samples = [
      booking('early-date-late-approval', '2025-01-01', expected, { availableAt: new Date('2025-02-02') }),
      booking('same-day-first', '2025-02-01', expected),
      booking('same-day-second', '2025-02-01', expected),
    ];

    expect(evaluateHistorySuggestions(samples)).toMatchObject({
      sampleCount: 3,
      coveredCount: 0,
    });
  });

  it('freezes training at holdout start and separates dimension accuracy from exact triple accuracy', () => {
    const historic: [string, string, string] = ['project-a', 'type-a', 'old-category'];
    const expected: [string, string, string] = ['project-a', 'type-a', 'new-category'];
    const samples = [
      booking('eligible', '2025-01-01', historic, { availableAt: new Date('2025-02-03') }),
      booking('late-confirmed', '2025-01-02', expected, { availableAt: new Date('2025-03-02') }),
      booking('exact-cutoff', '2025-02-01', expected, { availableAt: new Date('2025-03-01') }),
      booking('historical-proxy', '2025-01-03', historic),
      booking('test-1', '2025-03-01', expected, { availableAt: new Date('2025-03-02') }),
      booking('test-2', '2025-03-31', expected),
    ];

    expect(evaluateHistorySuggestions(samples, { holdoutStart: new Date('2025-03-01') })).toMatchObject({
      sampleCount: 2,
      coveredCount: 2,
      topOneCorrectCount: 0,
      topThreeCorrectCount: 0,
      topOneDimensionAccuracy: {
        project: { predictions: 2, correctTopOne: 2, accuracyBasisPoints: 10000 },
        transactionType: { predictions: 2, correctTopOne: 2, accuracyBasisPoints: 10000 },
        category: { predictions: 2, correctTopOne: 0, accuracyBasisPoints: 0 },
      },
      holdout: { start: '2025-03-01', eligibleHistoryCount: 2, transactionDateProxyCount: 1, unseenDimensionTripleCount: 2 },
      rankMarginCalibration: { 'no-runner-up': { predictions: 2, correctTopOne: 0, accuracyBasisPoints: 0 } },
    });
  });

  it('surfaces capped equal scores as tied evidence, not unique certainty', () => {
    const categoryA: [string, string, string] = ['project-a', 'type-a', 'category-a'];
    const categoryB: [string, string, string] = ['project-a', 'type-a', 'category-b'];
    const samples = [
      booking('source-a', '2025-03-01', categoryA),
      booking('source-b', '2025-03-01', categoryB),
      booking('test', '2025-04-01', categoryB),
    ];

    expect(evaluateHistorySuggestions(samples, { holdoutStart: new Date('2025-04-01') })).toMatchObject({
      topOneCorrectCount: 0,
      topThreeCorrectCount: 1,
      rankMarginCalibration: { tied: { predictions: 1, correctTopOne: 0, accuracyBasisPoints: 0 } },
    });
  });

  it('excludes the current booking version if its label was updated after the training cutoff', async () => {
    const knownRecord = {
      id: 'existing', date: new Date('2025-01-01'), accountId: 'account', direction: 'credit',
      amountMinor: 500n, counterparty: 'Example', reference: 'ref', description: 'Gift', rawRow: {},
      transactionBooking: {
        id: 'booking', projectId: 'project', transactionTypeId: 'type', categoryId: 'category',
        evidenceHash: 'hash', confirmedAt: new Date('2025-01-02'), updatedAt: new Date('2025-03-05'),
      },
    };
    const findMany = vi.fn().mockResolvedValue([
      knownRecord,
      { ...knownRecord, id: 'held-out', date: new Date('2025-03-01') },
    ]);

    const result = await evaluateHistorySuggestionsForUser(
      { transaction: { findMany } } as never,
      { userId: 'example-user', holdoutStart: new Date('2025-03-01') },
    );

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'example-user', transactionBooking: { isNot: null } },
      select: expect.objectContaining({
        transactionBooking: { select: expect.objectContaining({ confirmedAt: true, updatedAt: true }) },
      }),
    }));
    expect(result).toMatchObject({
      sampleCount: 1, coveredCount: 0,
      holdout: { eligibleHistoryCount: 0, transactionDateProxyCount: 0 },
    });
  });

  it('is deterministic for a fixed algorithm version and sample set', () => {
    const samples = [
      booking('tx-1', '2024-01-01T00:00:00.000Z', ['project-a', 'type-a', 'category-a']),
      booking('tx-2', '2025-01-01T00:00:00.000Z', ['project-a', 'type-a', 'category-a']),
    ];

    const first = evaluateHistorySuggestions(samples, {
      mode: 'chronological',
      algorithmVersion: 'history-v1-test',
    });
    const second = evaluateHistorySuggestions(samples, {
      mode: 'chronological',
      algorithmVersion: 'history-v1-test',
    });

    expect(first).toEqual(second);
    expect(first.algorithmVersion).toBe('history-v1-test');
  });
});
