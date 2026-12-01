import type { PrismaClient } from '@prisma/client';
import {
  HISTORY_SUGGESTION_ALGORITHM_VERSION,
  rankHistorySuggestions,
  type ApprovedHistoryBooking,
  type HistorySuggestionFacts,
  type RankedHistorySuggestion,
} from './historySuggestionService';
import { toHistorySuggestionFacts } from './transactionSuggestionFacts';

export type HistoryEvaluationMode = 'chronological' | 'leave-one-out';

/** The timestamp when this exact booking version was known, not its bank date. */
export type HistoryEvaluationBooking = ApprovedHistoryBooking & { availableAt?: Date };

export type EvaluationBand = {
  predictions: number;
  correctTopOne: number;
  accuracyBasisPoints: number;
};

export type HistorySuggestionEvaluationResult = {
  algorithmVersion: string;
  mode: HistoryEvaluationMode;
  sampleCount: number;
  coveredCount: number;
  uncoveredCount: number;
  coverageBasisPoints: number;
  topOneCorrectCount: number;
  topOneAccuracyBasisPoints: number;
  topThreeCorrectCount: number;
  topThreeAccuracyBasisPoints: number;
  confidenceCalibration: Record<string, EvaluationBand>;
  matcherBreakdown: Record<string, EvaluationBand>;
  topOneDimensionAccuracy: Record<'project' | 'transactionType' | 'category', EvaluationBand>;
  rankMarginCalibration: Record<string, EvaluationBand>;
  holdout: {
    start: string;
    eligibleHistoryCount: number;
    transactionDateProxyCount: number;
    unseenDimensionTripleCount: number;
  } | null;
  safeguards: {
    futureEvidenceExcluded: true;
    createsCategorizationSuggestion: false;
    createsTransactionBooking: false;
    mutatesBankFacts: false;
  };
};

const factsFromBooking = (booking: ApprovedHistoryBooking): HistorySuggestionFacts => ({
  transactionId: booking.transactionId,
  date: booking.date,
  accountId: booking.accountId,
  direction: booking.direction,
  amountMinor: booking.amountMinor,
  counterparty: booking.counterparty,
  counterpartyIban: booking.counterpartyIban,
  description: booking.description,
  paymentPurpose: booking.paymentPurpose,
});

const sameTriple = (
  candidate: Pick<RankedHistorySuggestion, 'projectId' | 'transactionTypeId' | 'categoryId'>,
  expected: Pick<ApprovedHistoryBooking, 'projectId' | 'transactionTypeId' | 'categoryId'>,
): boolean =>
  candidate.projectId === expected.projectId
  && candidate.transactionTypeId === expected.transactionTypeId
  && candidate.categoryId === expected.categoryId;

const accuracyBasisPoints = (correct: number, total: number): number =>
  total === 0 ? 0 : Math.round((correct * 10000) / total);

type BandCount = Omit<EvaluationBand, 'accuracyBasisPoints'>;

const finalizeBand = (band: BandCount): EvaluationBand => ({
  ...band,
  accuracyBasisPoints: accuracyBasisPoints(band.correctTopOne, band.predictions),
});

const addBand = (
  bands: Record<string, BandCount>,
  key: string,
  correct: boolean,
) => {
  const band = bands[key] ?? { predictions: 0, correctTopOne: 0 };
  band.predictions += 1;
  if (correct) band.correctTopOne += 1;
  bands[key] = band;
};

const finalizeBands = (
  bands: Record<string, BandCount>,
): Record<string, EvaluationBand> => Object.fromEntries(
  Object.entries(bands)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, band]) => [key, finalizeBand(band)]),
);

const sortedSamples = (samples: HistoryEvaluationBooking[]): HistoryEvaluationBooking[] =>
  [...samples].sort((left, right) => {
    const dateDifference = left.date.getTime() - right.date.getTime();
    if (dateDifference !== 0) return dateDifference;
    return left.transactionId.localeCompare(right.transactionId);
  });

// A bank date does not establish an ordering between transactions that day.
const bankDay = (date: Date): string => date.toISOString().slice(0, 10);

const historyForTarget = (
  samples: HistoryEvaluationBooking[],
  target: HistoryEvaluationBooking,
  mode: HistoryEvaluationMode,
): HistoryEvaluationBooking[] => samples.filter((candidate) => {
  if (candidate.transactionId === target.transactionId) return false;
  const candidateDay = bankDay(candidate.date);
  const targetDay = bankDay(target.date);
  if (candidateDay > targetDay) return false;
  if (mode === 'leave-one-out') return true;
  return candidateDay < targetDay
    && (!candidate.availableAt || candidate.availableAt.getTime() < Date.parse(targetDay));
});

const dimensionKey = (booking: ApprovedHistoryBooking): string =>
  JSON.stringify([booking.projectId, booking.transactionTypeId, booking.categoryId]);

const countUnseenTriples = (history: ApprovedHistoryBooking[], targets: ApprovedHistoryBooking[]): number => {
  const keys = new Set(history.map(dimensionKey));
  return targets.filter((target) => !keys.has(dimensionKey(target))).length;
};

const marginBand = (ranked: RankedHistorySuggestion[]): string => {
  if (ranked.length === 1) return 'no-runner-up';
  const gap = ranked[0]!.scoreBasisPoints - ranked[1]!.scoreBasisPoints;
  if (gap === 0) return 'tied';
  if (gap < 500) return '1–499-bp';
  if (gap < 1500) return '500–1499-bp';
  return '1500+-bp';
};

export const evaluateHistorySuggestions = (
  approvedBookings: HistoryEvaluationBooking[],
  options: {
    mode?: HistoryEvaluationMode;
    holdoutStart?: Date;
    algorithmVersion?: string;
  } = {},
): HistorySuggestionEvaluationResult => {
  const mode = options.mode ?? 'chronological';
  const algorithmVersion = options.algorithmVersion ?? HISTORY_SUGGESTION_ALGORITHM_VERSION;
  const samples = sortedSamples(approvedBookings);
  const holdoutStart = options.holdoutStart;
  if (holdoutStart && (mode !== 'chronological' || !Number.isFinite(holdoutStart.getTime())
    || holdoutStart.toISOString() !== `${bankDay(holdoutStart)}T00:00:00.000Z`)) {
    throw new Error('A fixed holdout requires chronological mode and a UTC calendar day.');
  }
  const holdoutDay = holdoutStart ? bankDay(holdoutStart) : null;
  const eligibleHistory = holdoutStart && holdoutDay ? samples.filter((sample) =>
    bankDay(sample.date) < holdoutDay
    && (!sample.availableAt || sample.availableAt.getTime() < holdoutStart.getTime()),
  ) : null;
  const targets = holdoutDay ? samples.filter((sample) => bankDay(sample.date) >= holdoutDay) : samples;
  const confidenceBands: Record<string, BandCount> = {};
  const matcherBands: Record<string, BandCount> = {};
  const dimensionBands = {
    project: { predictions: 0, correctTopOne: 0 },
    transactionType: { predictions: 0, correctTopOne: 0 },
    category: { predictions: 0, correctTopOne: 0 },
  };
  const marginBands: Record<string, BandCount> = {};
  let coveredCount = 0;
  let topOneCorrectCount = 0;
  let topThreeCorrectCount = 0;

  for (const target of targets) {
    const availableHistory = eligibleHistory ?? historyForTarget(samples, target, mode);
    const ranked = rankHistorySuggestions(factsFromBooking(target), availableHistory, {
      algorithmVersion,
      limit: 3,
    });
    const rankOne = ranked[0];
    if (!rankOne) continue;

    coveredCount += 1;
    const topOneCorrect = sameTriple(rankOne, target);
    const topThreeCorrect = ranked.some((candidate) => sameTriple(candidate, target));
    if (topOneCorrect) topOneCorrectCount += 1;
    if (topThreeCorrect) topThreeCorrectCount += 1;
    addBand(confidenceBands, rankOne.confidence, topOneCorrect);
    addBand(matcherBands, rankOne.matcher, topOneCorrect);
    addBand(marginBands, marginBand(ranked), topOneCorrect);
    addBand(dimensionBands, 'project', rankOne.projectId === target.projectId);
    addBand(dimensionBands, 'transactionType', rankOne.transactionTypeId === target.transactionTypeId);
    addBand(dimensionBands, 'category', rankOne.categoryId === target.categoryId);
  }

  return {
    algorithmVersion,
    mode,
    sampleCount: targets.length,
    coveredCount,
    uncoveredCount: targets.length - coveredCount,
    coverageBasisPoints: accuracyBasisPoints(coveredCount, targets.length),
    topOneCorrectCount,
    topOneAccuracyBasisPoints: accuracyBasisPoints(topOneCorrectCount, coveredCount),
    topThreeCorrectCount,
    topThreeAccuracyBasisPoints: accuracyBasisPoints(topThreeCorrectCount, coveredCount),
    confidenceCalibration: finalizeBands(confidenceBands),
    matcherBreakdown: finalizeBands(matcherBands),
    topOneDimensionAccuracy: {
      project: finalizeBand(dimensionBands.project),
      transactionType: finalizeBand(dimensionBands.transactionType),
      category: finalizeBand(dimensionBands.category),
    },
    rankMarginCalibration: finalizeBands(marginBands),
    holdout: holdoutDay && eligibleHistory ? {
      start: holdoutDay,
      eligibleHistoryCount: eligibleHistory.length,
      transactionDateProxyCount: eligibleHistory.filter(({ availableAt }) => !availableAt).length,
      unseenDimensionTripleCount: countUnseenTriples(eligibleHistory, targets),
    } : null,
    safeguards: {
      futureEvidenceExcluded: true,
      createsCategorizationSuggestion: false,
      createsTransactionBooking: false,
      mutatesBankFacts: false,
    },
  };
};


type HistoryEvaluationDb = Pick<PrismaClient, 'transaction'>;

export const evaluateHistorySuggestionsForUser = async (
  db: HistoryEvaluationDb,
  input: {
    userId: string;
    mode?: HistoryEvaluationMode;
    holdoutStart?: Date;
    algorithmVersion?: string;
  },
): Promise<HistorySuggestionEvaluationResult> => {
  const records = await db.transaction.findMany({
    where: {
      userId: input.userId,
      transactionBooking: { isNot: null },
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      date: true,
      accountId: true,
      direction: true,
      amountMinor: true,
      counterparty: true,
      reference: true,
      description: true,
      rawRow: true,
      transactionBooking: {
        select: {
          id: true,
          projectId: true,
          transactionTypeId: true,
          categoryId: true,
          evidenceHash: true,
          confirmedAt: true,
          updatedAt: true,
        },
      },
    },
  });

  const approvedBookings: HistoryEvaluationBooking[] = [];
  for (const record of records) {
    if (!record.transactionBooking) continue;
    approvedBookings.push({
      ...toHistorySuggestionFacts(record),
      bookingId: record.transactionBooking.id,
      projectId: record.transactionBooking.projectId,
      transactionTypeId: record.transactionBooking.transactionTypeId,
      categoryId: record.transactionBooking.categoryId,
      bookingEvidenceHash: record.transactionBooking.evidenceHash,
      // Current DB rows are not point-in-time versions. A later correction
      // excludes the row rather than leaking the new category into training.
      availableAt: new Date(Math.max(
        record.transactionBooking.confirmedAt.getTime(),
        record.transactionBooking.updatedAt.getTime(),
      )),
    });
  }

  return evaluateHistorySuggestions(approvedBookings, {
    mode: input.mode,
    holdoutStart: input.holdoutStart,
    algorithmVersion: input.algorithmVersion,
  });
};
