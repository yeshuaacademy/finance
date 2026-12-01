import { describe, expect, it } from 'vitest';
import { auditWorkbookTaxonomy } from '../../lib/import/workbookTaxonomyAudit';

const bank = (date: string, direction = 'Debit') => ({
  Date: date, Account: 'TEST-ACCOUNT', Counterparty: 'TEST-COUNTERPARTY', 'Debit/credit': direction,
  'Name / Description': 'Example', 'Amount (EUR)': '10,20', Code: 'GT', Notifications: 'Test',
});
const old = (date: string, direction = 'Debit') => ({
  ...bank(date, direction), Categorie: 'Original project', bestemming: 'Original purpose',
});
const current = (date: string, category = 'Training', direction = 'Debit') => ({
  ...bank(date, direction), Klant: 'New project', Type: 'Programs', Category: category,
});
const inspect = (original: Record<string, unknown>[], annual: Record<string, unknown>[]) =>
  auditWorkbookTaxonomy({ id: 'initial', rows: original }, [{ id: 'annual', rows: annual }]);

describe('workbook taxonomy audit', () => {
  it('joins the same bank row without using its labels, returns counts only and preserves original literals', () => {
    const result = inspect([old('2025-01-01')], [current('2025-01-01')]);
    expect(result).toMatchObject({ dryRun: true, writesPerformed: false, uniquelyLinked: 1 });
    expect(result.matrix[0]).toMatchObject({
      originalLabels: [['Original project'], ['Original purpose']],
      linkedCount: 1, proposedMappings: [{ labels: [['New project'], ['Programs'], ['Training']], count: 1 }],
      disposition: 'REVIEW_ONLY',
    });
    expect(JSON.stringify(result)).not.toMatch(/TEST-ACCOUNT|TEST-COUNTERPARTY|2025-01-01|10,20|Example/);
  });

  it('never pairs ambiguous duplicates or transactions with only an amount and date in common', () => {
    const result = inspect([old('2025-01-01'), old('2025-01-02')], [
      current('2025-01-01'), current('2025-01-01'),
      { ...current('2025-01-02'), Notifications: 'Different purpose' },
    ]);
    expect(result).toMatchObject({ uniquelyLinked: 0, ambiguousOriginalRows: 1 });
    expect(result.matrix[0]?.disposition).toBe('NO_EVIDENCE');
  });

  it('flags actual mapping splits without moving an entry or collapsing credit into debit', () => {
    const result = inspect([old('2025-01-01'), old('2025-01-02'), old('2025-01-03', 'Credit')], [
      current('2025-01-01'), current('2025-01-02', 'Equipment'), current('2025-01-03', 'Training', 'Credit'),
    ]);
    expect(result.matrix.map((entry) => [entry.direction, entry.disposition])).toEqual([
      ['debit', 'CONFLICT'], ['credit', 'REVIEW_ONLY'],
    ]);
  });

  it('flags formatting variants only inside the same project, type and bank direction', () => {
    const result = inspect([], [
      current('2025-01-01'), current('2025-01-02', ' training  '), current('2025-01-03', 'TRAINING', 'Credit'),
      { ...current('2025-01-04', 'TRAINING'), Klant: 'Other project' },
      { ...current('2025-01-05', 'TRAINING'), Type: 'Travel' },
    ]);
    expect(result.combinedAnnualVariants).toEqual([
      { scope: ['debit', 'new project', 'programs'], labels: [{ label: ' training  ', count: 1 }, { label: 'Training', count: 1 }] },
    ]);
  });
});
