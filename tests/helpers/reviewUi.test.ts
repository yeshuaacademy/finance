import { describe, expect, it } from 'vitest';
import {
  canConfirmReviewRow,
  getNextFocusedReview,
  getReviewComparison,
  getReviewConfirmLabel,
  getReviewReliability,
  getReviewSelectionValidity,
} from '../../src/helpers/review-ui';
import type { EvidenceRichReviewItem } from '../../src/libs/api';

const makeItem = (overrides: Partial<EvidenceRichReviewItem> = {}): EvidenceRichReviewItem => ({
  id: 'tx-1',
  transactionId: 'tx-1',
  previewFingerprint: null,
  displayDate: '2026-07-01T00:00:00.000Z',
  rawIngDate: '2026-07-01',
  counterparty: 'Vendor',
  counterpartyIban: null,
  accountIdentifier: null,
  accountName: null,
  amount: -10,
  amountMinor: '1000',
  currency: 'EUR',
  direction: 'debit',
  directionLabel: 'Afschrijving',
  description: 'Test transaction',
  paymentPurpose: null,
  source: 'test',
  deterministicStatus: 'unmatched',
  statusLabel: 'Geen match',
  reason: 'Handmatige controle nodig',
  proposed: null,
  prefill: {
    source: 'NONE' as const,
    complete: false,
    weakFallback: false,
    scoreBasisPoints: null,
    confidence: null,
    matcher: null,
  },
  alternatives: [],
  evidence: {
    matchedRuleIds: [],
    historicalRecordIds: [],
    evidenceHashes: [],
    importFingerprint: null,
    exactReplayKey: null,
    reason: 'Handmatige controle nodig',
  },
  safeDeterministicCandidate: false,
  requiresAdministratorApproval: true,
  sideEffects: {
    createsTransactionBooking: false,
    closesPeriod: false,
  },
  ...overrides,
});

type Alternative = EvidenceRichReviewItem['alternatives'][number];
const reviewAlternative = (overrides: Partial<Alternative> = {}): Alternative => ({
  suggestionId: 'suggestion-1',
  rank: 1,
  matcher: 'NORMALIZED_HISTORY',
  confidence: 'EXACT_FALLBACK',
  confidenceLabel: 'Exact',
  reason: 'Eerdere transactie',
  matchedRuleIds: [],
  historicalRecordIds: [],
  evidenceHashes: [],
  evidenceHash: 'evidence',
  producerKey: 'owner-history',
  producerVersion: 'v2',
  scoreBasisPoints: null,
  eligible: true,
  projectId: 'project-1',
  projectCode: 'YA',
  projectLabel: 'YA',
  transactionTypeId: 'type-1',
  transactionTypeLabel: 'Schenking',
  categoryId: 'cat-1',
  categoryLabel: 'Giften',
  complete: true,
  ...overrides,
});

describe('review UI helpers', () => {
  it('shows conflicts without displaying an invented probability', () => {
    const reliability = getReviewReliability(makeItem({
      deterministicStatus: 'conflict',
      alternatives: [{ confidence: 'EXACT_FALLBACK' } as EvidenceRichReviewItem['alternatives'][number]],
    }));
    expect(reliability).toMatchObject({ band: 'red', label: 'Tegenstrijdige voorstellen' });
    expect(reliability).not.toHaveProperty('score');
  });

  it('labels actual prefill provenance instead of an unrelated alternative', () => {
    const item = makeItem({
      deterministicStatus: 'finalized',
      alternatives: [{ confidence: 'EXACT_FALLBACK' } as EvidenceRichReviewItem['alternatives'][number]],
    });
    expect(getReviewReliability(item).label).toBe('Geen voorstel ingevuld');
    expect(getReviewReliability({
      ...item, prefill: { ...item.prefill, source: 'AUTHORITATIVE_TRANSACTION' },
    }).label).toBe('Bestaande classificatie');
    expect(getReviewReliability({
      ...item, prefill: { ...item.prefill, source: 'EXISTING_BOOKING' },
    }).label).toBe('Bestaande boeking');
  });

  it('counts unique evidence only for the actual selected suggestion', () => {
    const first = reviewAlternative({
      matcher: 'FUZZY_HISTORY', confidence: 'FUZZY',
      historicalRecordIds: ['history-1', 'history-1', 'history-2'], matchedRuleIds: ['rule-1'],
    });
    const unrelated = reviewAlternative({ historicalRecordIds: ['other-history'] });
    const item = makeItem({
      proposed: first,
      prefill: {
        ...makeItem().prefill, source: 'LEGACY_HISTORY_FALLBACK', weakFallback: true,
        complete: true, confidence: 'FUZZY', matcher: 'FUZZY_HISTORY', scoreBasisPoints: 6400,
      },
      alternatives: [first, unrelated],
    });
    expect(getReviewReliability(item)).toMatchObject({
      label: 'Vergelijkbare omschrijving',
      detail: 'Terugval op een ouder voorstel.',
      selectedEvidenceLabel: '2 historische verwijzingen · 1 regelverwijzing',
      selectedReason: 'Eerdere transactie',
    });
    expect(getReviewReliability({ ...item, alternatives: [unrelated, first] })).toMatchObject({ selectedEvidenceLabel: null, selectedReason: null });
    expect(getReviewReliability({ ...item, alternatives: [{ ...first, eligible: false }] }).selectedEvidenceLabel).toBeNull();
    expect(getReviewReliability(item)).not.toHaveProperty('score');
  });

  it('shows distinct eligible classification options with real labels for comparisons', () => {
    const first = reviewAlternative();
    const duplicate = reviewAlternative({ suggestionId: 'other-same' });
    const different = reviewAlternative({ categoryId: 'cat-2', categoryLabel: 'Overig' });
    const invalid = reviewAlternative({ categoryId: 'invalid', eligible: false });
    expect(getReviewComparison(makeItem({ alternatives: [first, duplicate, different, invalid] })))
      .toMatchObject([
        { project: 'YA', type: 'Schenking', category: 'Giften', matcher: 'Historische omschrijving' },
        { project: 'YA', type: 'Schenking', category: 'Overig', matcher: 'Historische omschrijving' },
      ]);
  });

  it('prioritizes uncertain rows, preserving order within each band', () => {
    const green = makeItem({ transactionId: 'green', deterministicStatus: 'finalized' });
    const gray = makeItem({ transactionId: 'gray' });
    const red = makeItem({ transactionId: 'red', deterministicStatus: 'conflict' });
    const otherRed = makeItem({ transactionId: 'other-red', deterministicStatus: 'conflict' });
    const items = [green, gray, red, otherRed];

    expect(getNextFocusedReview(items, new Set())).toBe(red);
    expect(getNextFocusedReview(items, new Set(['red']))).toBe(otherRed);
    expect(getNextFocusedReview(items, new Set(['red', 'other-red']))).toBe(gray);
    expect(getNextFocusedReview(items, new Set(['green', 'gray', 'red', 'other-red']))).toBeNull();
    expect(getNextFocusedReview([], new Set())).toBeNull();
  });

  it('blocks viewers, busy rows, and incomplete classifications', () => {
    const complete = { projectId: 'project-1', transactionTypeId: 'type-1', categoryId: 'category-1' };
    expect(canConfirmReviewRow({ admin: false, busy: false, ...complete })).toBe(false);
    expect(canConfirmReviewRow({ admin: true, busy: true, ...complete })).toBe(false);
    expect(canConfirmReviewRow({ admin: true, busy: false, ...complete, categoryId: '' })).toBe(false);
    expect(canConfirmReviewRow({ admin: true, busy: false, ...complete })).toBe(true);
  });

  it('communicates viewer, saving, unchanged, and changed states', () => {
    expect(getReviewConfirmLabel({ admin: false, busy: false, changed: false })).toBe('Alleen beheerder');
    expect(getReviewConfirmLabel({ admin: true, busy: true, changed: false })).toBe('Opslaan…');
    expect(getReviewConfirmLabel({ admin: true, busy: false, changed: false })).toBe('Bevestigen');
    expect(getReviewConfirmLabel({ admin: true, busy: false, changed: true })).toBe('Wijzigingen bevestigen');
  });

  it('requires visible project, type, and category options before confirmation is allowed', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: 'project-1',
      transactionTypeId: 'type-credit',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'YA', name: 'Yeshua Academy' }],
      transactionTypes: [
        { id: 'type-credit', literalName: 'Schenking in', direction: 'credit' },
        { id: 'type-debit', literalName: 'Bankkosten', direction: 'debit' },
      ],
      compatibleTransactionTypes: [
        { id: 'type-credit', literalName: 'Schenking in', direction: 'credit' },
      ],
      categories: [{ id: 'category-1', name: 'Giften' }],
    });

    expect(validity.canConfirm).toBe(true);
    expect(validity.projectVisible).toBe(true);
    expect(validity.transactionTypeVisible).toBe(true);
    expect(validity.categoryVisible).toBe(true);
    expect(validity.issues).toEqual([]);
  });

  it('blocks missing project IDs with a deterministic warning', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: '',
      transactionTypeId: 'type-credit',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'YA', name: 'Yeshua Academy' }],
      transactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      compatibleTransactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      categories: [{ id: 'category-1', name: 'Giften' }],
    });

    expect(validity.canConfirm).toBe(false);
    expect(validity.issues).toEqual([
      expect.objectContaining({
        field: 'project',
        code: 'missing-project-id',
        message: 'Kies een geldige Klant.',
        rawId: null,
      }),
    ]);
  });

  it('blocks project IDs that are not available in the current project options', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: 'project-missing',
      transactionTypeId: 'type-credit',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'YA', name: 'Yeshua Academy' }],
      transactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      compatibleTransactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      categories: [{ id: 'category-1', name: 'Giften' }],
    });

    expect(validity.canConfirm).toBe(false);
    expect(validity.issues[0]).toMatchObject({
      field: 'project',
      code: 'unavailable-project',
      message: 'De voorgestelde Klant is niet meer beschikbaar. Kies een geldige Klant.',
      rawId: 'project-missing',
    });
  });

  it('blocks category IDs that are not available in the current category options', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: 'project-1',
      transactionTypeId: 'type-credit',
      categoryId: 'category-missing',
      projects: [{ id: 'project-1', code: 'YA', name: 'Yeshua Academy' }],
      transactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      compatibleTransactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      categories: [{ id: 'category-1', name: 'Giften' }],
    });

    expect(validity.canConfirm).toBe(false);
    expect(validity.issues[0]).toMatchObject({
      field: 'category',
      code: 'unavailable-category',
      message: 'De voorgestelde categorie is niet meer beschikbaar. Kies een geldige categorie.',
      rawId: 'category-missing',
    });
  });

  it('blocks transaction types that are missing from the compatible options', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: 'project-1',
      transactionTypeId: 'type-missing',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'YA', name: 'Yeshua Academy' }],
      transactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      compatibleTransactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      categories: [{ id: 'category-1', name: 'Giften' }],
    });

    expect(validity.canConfirm).toBe(false);
    expect(validity.issues[0]).toMatchObject({
      field: 'transactionType',
      code: 'unavailable-transaction-type',
      message: 'Het voorgestelde transactietype is niet meer beschikbaar. Kies een geldig transactietype.',
      rawId: 'type-missing',
    });
  });

  it('blocks transaction types that exist but are not compatible with the transaction direction', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: 'project-1',
      transactionTypeId: 'type-debit',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'YA', name: 'Yeshua Academy' }],
      transactionTypes: [
        { id: 'type-credit', literalName: 'Schenking in', direction: 'credit' },
        { id: 'type-debit', literalName: 'Bankkosten', direction: 'debit' },
      ],
      compatibleTransactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' }],
      categories: [{ id: 'category-1', name: 'Giften' }],
    });

    expect(validity.canConfirm).toBe(false);
    expect(validity.issues[0]).toMatchObject({
      field: 'transactionType',
      code: 'wrong-direction-transaction-type',
      message: 'Het voorgestelde transactietype is niet beschikbaar voor deze richting. Kies een geldig transactietype voordat je bevestigt.',
      rawId: 'type-debit',
    });
  });

  it('keeps viewer and busy rows blocked even when the visible options are valid', () => {
    const validInput = {
      projectId: 'project-1',
      transactionTypeId: 'type-credit',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'YA', name: 'Yeshua Academy' }],
      transactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' as const }],
      compatibleTransactionTypes: [{ id: 'type-credit', literalName: 'Schenking in', direction: 'credit' as const }],
      categories: [{ id: 'category-1', name: 'Giften' }],
    };

    expect(getReviewSelectionValidity({ admin: false, busy: false, ...validInput }).canConfirm).toBe(false);
    expect(getReviewSelectionValidity({ admin: true, busy: true, ...validInput }).canConfirm).toBe(false);
  });

  it('accepts null-direction (both) types as compatible with credit transactions', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: 'project-1',
      transactionTypeId: 'type-both',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'FTK', name: 'FTK' }],
      transactionTypes: [{ id: 'type-both', literalName: 'Schenking', direction: null }],
      compatibleTransactionTypes: [{ id: 'type-both', literalName: 'Schenking', direction: null }],
      categories: [{ id: 'category-1', name: 'schenking FTK' }],
    });
    expect(validity.canConfirm).toBe(true);
    expect(validity.issues).toEqual([]);
  });

  it('accepts null-direction (both) types as compatible with debit transactions', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: 'project-1',
      transactionTypeId: 'type-both',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'FTK', name: 'FTK' }],
      transactionTypes: [{ id: 'type-both', literalName: 'Ondersteuning', direction: null }],
      compatibleTransactionTypes: [{ id: 'type-both', literalName: 'Ondersteuning', direction: null }],
      categories: [{ id: 'category-1', name: 'Ondersteuning Zambia' }],
    });
    expect(validity.canConfirm).toBe(true);
    expect(validity.issues).toEqual([]);
  });

  it('uses Klant terminology in missing-project-id message', () => {
    const validity = getReviewSelectionValidity({
      admin: true,
      busy: false,
      projectId: '',
      transactionTypeId: 'type-both',
      categoryId: 'category-1',
      projects: [{ id: 'project-1', code: 'FTK', name: 'FTK' }],
      transactionTypes: [{ id: 'type-both', literalName: 'Schenking', direction: null }],
      compatibleTransactionTypes: [{ id: 'type-both', literalName: 'Schenking', direction: null }],
      categories: [{ id: 'category-1', name: 'schenking FTK' }],
    });
    expect(validity.issues[0]).toMatchObject({ field: 'project', code: 'missing-project-id', message: 'Kies een geldige Klant.' });
  });

  it('keeps the changed label separate from confirmation eligibility and reliability', () => {
    expect(getReviewConfirmLabel({ admin: true, busy: false, changed: false })).toBe('Bevestigen');
    expect(getReviewConfirmLabel({ admin: true, busy: false, changed: true })).toBe('Wijzigingen bevestigen');
    expect(getReviewReliability(makeItem({
      deterministicStatus: 'conflict',
      alternatives: [{ confidence: 'EXACT_FALLBACK' } as EvidenceRichReviewItem['alternatives'][number]],
    }))).toMatchObject({ band: 'red', label: 'Tegenstrijdige voorstellen' });
  });
});
