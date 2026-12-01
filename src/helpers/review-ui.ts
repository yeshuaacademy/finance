import type {
  EvidenceRichReviewItem,
  ReviewCategoryOption,
  ReviewPrefillMetadata,
  ReviewProjectOption,
  ReviewTransactionTypeOption,
} from '@/libs/api';

export type ReviewConfidenceFilter = 'all' | 'green' | 'amber' | 'red' | 'gray';

type ReviewReliabilityBand = Exclude<ReviewConfidenceFilter, 'all'>;

const classNames: Record<ReviewReliabilityBand, string> = {
  green: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  amber: 'border-amber-300 bg-amber-50 text-amber-900',
  red: 'border-rose-300 bg-rose-50 text-rose-800',
  gray: 'border-stone-300 bg-stone-100 text-stone-700',
};

// Keep local focus order aligned with the API's existing confidence filters.
const getReviewBand = (item: EvidenceRichReviewItem): ReviewReliabilityBand => {
  const confidence = item.alternatives[0]?.confidence;
  if (item.deterministicStatus === 'conflict') return 'red';
  if (item.deterministicStatus === 'finalized' || confidence === 'EXACT_FALLBACK') return 'green';
  if (confidence === 'OVERALL') return 'amber';
  if (confidence === 'FUZZY') return 'red';
  return 'gray';
};

function getMatcherLabel(matcher: string | null): string | null {
  switch (matcher) {
    case 'RULE_CANDIDATE': return 'Regelkandidaat';
    case 'NORMALIZED_HISTORY': return 'Historische omschrijving';
    case 'FUZZY_HISTORY': return 'Vergelijkbare omschrijving';
    case 'BEST_HISTORY': return 'Historische suggestie';
    case 'DIRECTION_DEFAULT': return 'Alleen transactierichting';
    default: return null;
  }
}

const alternativeSuggestionSources: ReadonlySet<ReviewPrefillMetadata['source']> = new Set([
  'OWNER_HISTORY_V2',
  'LEGACY_HISTORY_FALLBACK',
]);

function selectedEvidence(item: EvidenceRichReviewItem): EvidenceRichReviewItem['alternatives'][number] | null {
  const selected = item.alternatives[0];
  const { prefill, proposed } = item;
  if (!proposed || !alternativeSuggestionSources.has(prefill.source) || !selected?.eligible) return null;
  if (selected.projectId !== proposed.projectId || selected.transactionTypeId !== proposed.transactionTypeId
    || selected.categoryId !== proposed.categoryId || selected.matcher !== prefill.matcher
    || selected.confidence !== prefill.confidence) return null;
  return selected;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export type ReviewReliability = {
  band: ReviewReliabilityBand;
  label: string;
  detail: string;
  className: string;
  selectedEvidenceLabel: string | null;
  selectedReason: string | null;
};

export const getReviewReliability = (item: EvidenceRichReviewItem): ReviewReliability => {
  const { prefill } = item;
  const band = getReviewBand(item);
  const selected = selectedEvidence(item);
  const historyCount = new Set(selected?.historicalRecordIds ?? []).size;
  const ruleCount = new Set(selected?.matchedRuleIds ?? []).size;
  const selectedEvidenceLabel = [
    historyCount ? plural(historyCount, 'historische verwijzing', 'historische verwijzingen') : null,
    ruleCount ? plural(ruleCount, 'regelverwijzing', 'regelverwijzingen') : null,
  ].filter(Boolean).join(' · ') || null;
  const base = { band, className: classNames[band], selectedEvidenceLabel, selectedReason: selected?.reason?.trim() || null };
  const usingLegacy = prefill.weakFallback || prefill.source === 'LEGACY_HISTORY_FALLBACK';

  if (item.deterministicStatus === 'conflict') {
    return { ...base, label: 'Tegenstrijdige voorstellen', detail: 'Vergelijk de verschillende indelingen voordat je bevestigt.' };
  }
  if (prefill.source === 'AUTHORITATIVE_TRANSACTION') {
    return { ...base, label: 'Bestaande classificatie', detail: 'De waarden komen rechtstreeks uit deze transactie.' };
  }
  if (prefill.source === 'EXISTING_BOOKING') {
    return { ...base, label: 'Bestaande boeking', detail: 'De waarden komen uit een eerdere boeking voor deze transactie.' };
  }
  if (usingLegacy || prefill.source === 'OWNER_HISTORY_V2') {
    const label = getMatcherLabel(prefill.matcher) ?? 'Historisch voorstel';
    const source = usingLegacy
      ? 'Terugval op een ouder voorstel.'
      : prefill.matcher === 'RULE_CANDIDATE'
        ? 'Voorstel op basis van een gevonden regel.'
        : prefill.matcher === 'DIRECTION_DEFAULT'
          ? 'De richting is de enige aanwijzing.'
          : 'Voorstel uit eerder ingedeelde transacties.';
    return { ...base, label, detail: prefill.complete ? source : `${source} De indeling is onvolledig.` };
  }
  return {
    ...base,
    label: 'Geen voorstel ingevuld',
    className: classNames.gray,
    detail: 'Kies zelf klant, type en categorie.',
  };
};

export const getReviewComparison = (item: EvidenceRichReviewItem) => {
  const seen = new Set<string>();
  return item.alternatives.flatMap((alternative) => {
    if (!alternative.eligible || !alternative.complete) return [];
    const key = JSON.stringify([alternative.projectId, alternative.transactionTypeId, alternative.categoryId]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      key,
      project: alternative.projectLabel || alternative.projectCode || 'Naam niet beschikbaar',
      type: alternative.transactionTypeLabel || 'Naam niet beschikbaar',
      category: alternative.categoryLabel || 'Naam niet beschikbaar',
      matcher: getMatcherLabel(alternative.matcher) ?? 'Matchmethode niet beschikbaar',
    }];
  });
};

const reviewFocusOrder: ReviewReliability['band'][] = ['red', 'gray', 'amber', 'green'];

export const getNextFocusedReview = (
  items: EvidenceRichReviewItem[],
  excluded: ReadonlySet<string>,
): EvidenceRichReviewItem | null => {
  for (const band of reviewFocusOrder) {
    const next = items.find((item) => !excluded.has(item.transactionId) && getReviewBand(item) === band);
    if (next) return next;
  }
  return null;
};

export const canConfirmReviewRow = (input: {
  admin: boolean;
  busy: boolean;
  projectId: string;
  transactionTypeId: string;
  categoryId: string;
}): boolean => Boolean(
  input.admin
  && !input.busy
  && input.projectId
  && input.transactionTypeId
  && input.categoryId,
);

export type ReviewSelectionIssueCode =
  | 'missing-project-id'
  | 'unavailable-project'
  | 'missing-transaction-type-id'
  | 'unavailable-transaction-type'
  | 'wrong-direction-transaction-type'
  | 'missing-category-id'
  | 'unavailable-category';

export type ReviewSelectionIssue = {
  field: 'project' | 'transactionType' | 'category';
  code: ReviewSelectionIssueCode;
  message: string;
  rawId: string | null;
};

export type ReviewSelectionValidity = {
  canConfirm: boolean;
  projectVisible: boolean;
  transactionTypeVisible: boolean;
  categoryVisible: boolean;
  issues: ReviewSelectionIssue[];
};

const hasId = (value: string) => value.trim().length > 0;

const includesId = <T extends { id: string }>(items: T[], id: string): boolean =>
  items.some((item) => item.id === id);

export const getReviewSelectionValidity = (input: {
  admin: boolean;
  busy: boolean;
  projectId: string;
  transactionTypeId: string;
  categoryId: string;
  projects: ReviewProjectOption[];
  transactionTypes: ReviewTransactionTypeOption[];
  compatibleTransactionTypes: ReviewTransactionTypeOption[];
  categories: ReviewCategoryOption[];
}): ReviewSelectionValidity => {
  const issues: ReviewSelectionIssue[] = [];

  const projectVisible = hasId(input.projectId) && includesId(input.projects, input.projectId);
  const transactionTypeVisible = hasId(input.transactionTypeId)
    && includesId(input.compatibleTransactionTypes, input.transactionTypeId);
  const transactionTypeExists = hasId(input.transactionTypeId)
    && includesId(input.transactionTypes, input.transactionTypeId);
  const categoryVisible = hasId(input.categoryId) && includesId(input.categories, input.categoryId);

  if (!hasId(input.projectId)) {
    issues.push({
      field: 'project',
      code: 'missing-project-id',
      message: 'Kies een geldige Klant.',
      rawId: null,
    });
  } else if (!projectVisible) {
    issues.push({
      field: 'project',
      code: 'unavailable-project',
      message: 'De voorgestelde Klant is niet meer beschikbaar. Kies een geldige Klant.',
      rawId: input.projectId,
    });
  }

  if (!hasId(input.transactionTypeId)) {
    issues.push({
      field: 'transactionType',
      code: 'missing-transaction-type-id',
      message: 'Kies een geldig transactietype.',
      rawId: null,
    });
  } else if (!transactionTypeVisible) {
    issues.push({
      field: 'transactionType',
      code: transactionTypeExists
        ? 'wrong-direction-transaction-type'
        : 'unavailable-transaction-type',
      message: transactionTypeExists
        ? 'Het voorgestelde transactietype is niet beschikbaar voor deze richting. Kies een geldig transactietype voordat je bevestigt.'
        : 'Het voorgestelde transactietype is niet meer beschikbaar. Kies een geldig transactietype.',
      rawId: input.transactionTypeId,
    });
  }

  if (!hasId(input.categoryId)) {
    issues.push({
      field: 'category',
      code: 'missing-category-id',
      message: 'Kies een geldige categorie.',
      rawId: null,
    });
  } else if (!categoryVisible) {
    issues.push({
      field: 'category',
      code: 'unavailable-category',
      message: 'De voorgestelde categorie is niet meer beschikbaar. Kies een geldige categorie.',
      rawId: input.categoryId,
    });
  }

  return {
    canConfirm: Boolean(input.admin && !input.busy && issues.length === 0),
    projectVisible,
    transactionTypeVisible,
    categoryVisible,
    issues,
  };
};

export const getReviewConfirmLabel = (input: {
  admin: boolean;
  busy: boolean;
  changed: boolean;
}): string => {
  if (!input.admin) return 'Alleen beheerder';
  if (input.busy) return 'Opslaan…';
  return input.changed ? 'Wijzigingen bevestigen' : 'Bevestigen';
};

export type ReviewPrefillTone = 'neutral' | 'warning' | 'muted';

export type ReviewPrefillPresentation = {
  label: string;
  tone: ReviewPrefillTone;
};

export const getReviewPrefillPresentation = (prefill: ReviewPrefillMetadata): ReviewPrefillPresentation => {
  switch (prefill.source) {
    case 'OWNER_HISTORY_V2':
      return { label: 'Beste beschikbare historische match', tone: 'neutral' };
    case 'LEGACY_HISTORY_FALLBACK':
      return { label: 'Zwakke historische fallback — zorgvuldig controleren', tone: 'warning' };
    case 'EXISTING_BOOKING':
      return { label: 'Bestaande boeking', tone: 'neutral' };
    case 'AUTHORITATIVE_TRANSACTION':
      return { label: 'Bestaande classificatie', tone: 'neutral' };
    case 'NONE':
    default:
      return { label: 'Geen geldig voorstel', tone: 'muted' };
  }
};
