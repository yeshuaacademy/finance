import { describe, expect, it, vi } from 'vitest';
import {
  categoryDuplicateKey,
  getCategoryDuplicatePreview,
  previewCategoryDuplicates,
  type CategoryUsage,
} from '../../server/services/categoryDuplicatePreviewService';

const usage = (id: string, label: string, changes: Partial<CategoryUsage> = {}): CategoryUsage => ({
  projectId: 'project-1',
  projectName: 'Project A',
  transactionTypeId: 'type-1',
  transactionTypeName: 'Running costs',
  direction: 'debit',
  categoryId: id,
  categoryName: label,
  bookingCount: 1,
  ...changes,
});

describe('category duplicate preview', () => {
  it('compares formatting variants without changing display labels or amounts', () => {
    const labels = [' Kerk  Kosten ', 'kerk\u00a0kosten', 'Kerk Kosten'];
    expect(labels.map(categoryDuplicateKey)).toEqual(['kerk kosten', 'kerk kosten', 'kerk kosten']);
    const result = previewCategoryDuplicates(labels.map((label, index) => usage(String(index), label, {
      bookingCount: index + 1,
    })));
    expect(result).toMatchObject({ writesPerformed: false, dryRun: true });
    expect(result.scopes).toHaveLength(1);
    expect(result.scopes[0]).toMatchObject({
      project: { label: 'Project A' },
      transactionType: { label: 'Running costs' },
      direction: 'expense',
      bookingCount: 6,
    });
    const [candidate] = result.scopes[0].candidates;
    expect(candidate.kind).toBe('FORMAT_VARIANT');
    expect(candidate.labels.map(({ label }) => label)).toEqual(expect.arrayContaining(labels));
  });

  it('does not pool projects, types, or bank directions with identical labels', () => {
    const rows = [
      usage('a', 'Giften'),
      usage('b', 'giften', { direction: 'credit' }),
      usage('c', 'giften', { projectId: 'project-2' }),
      usage('d', 'giften', { transactionTypeId: 'type-2' }),
    ];
    const result = previewCategoryDuplicates(rows, [{ left: 'giften', right: 'schenkingen' }]);
    expect(result.scopes).toHaveLength(4);
    expect(result.scopes.every((scope) => scope.candidates.length === 0)).toBe(true);
    expect(result.scopes.map((scope) => scope.direction)).toContain('income');
  });

  it('identifies supplied semantic pairs only within scope and flags shared categories', () => {
    const rows = [
      usage('a', 'Websitekosten'),
      usage('b', 'Hosting'),
      usage('c', 'Webbeheer'),
      usage('a', 'Websitekosten', { projectId: 'project-2' }),
      usage('d', 'Webbeheer', { projectId: 'project-2', direction: 'credit' }),
    ];
    const hints = [
      { left: ' websitekosten ', right: 'HOSTING' },
      { left: 'Hosting', right: 'Websitekosten' },
      { left: 'hosting', right: 'Hosting' },
      { left: 'Webbeheer', right: 'Niet gevonden' },
      { left: 'Hosting', right: 'Niet gevonden' },
    ];
    const result = previewCategoryDuplicates(rows, hints);
    const candidates = result.scopes.flatMap((scope) => scope.candidates);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      kind: 'SEMANTIC_HINT',
      labels: [
        { id: 'b', label: 'Hosting', usedInOtherScopes: false },
        { id: 'a', label: 'Websitekosten', usedInOtherScopes: true },
      ],
    });
    expect(previewCategoryDuplicates([...rows].reverse(), [...hints].reverse())).toEqual(result);
    expect(previewCategoryDuplicates(rows).scopes.every((s) => !s.candidates.length)).toBe(true);
  });

  it('queries only aggregated active booking metadata with a bound workspace', async () => {
    const $queryRaw = vi.fn().mockResolvedValue([usage('a', 'Giften')]);
    const preview = await getCategoryDuplicatePreview({ $queryRaw }, 'workspace-from-auth');
    expect($queryRaw).toHaveBeenCalledOnce();
    const [query] = $queryRaw.mock.calls[0];
    expect(query.values).toEqual(['workspace-from-auth']);
    expect(query.sql).toContain('GROUP BY');
    expect(query.sql).toContain('b."workspaceId" = ?');
    expect(query.sql).toContain('c."isActive" = true');
    expect(query.sql).not.toContain('amountMinor');
    expect(preview.scopes).toHaveLength(1);
  });
});
