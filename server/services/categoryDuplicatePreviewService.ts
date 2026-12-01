import { Prisma, type PrismaClient } from '@prisma/client';

export type SemanticAliasHint = { left: string; right: string };
export type CategoryUsage = {
  projectId: string;
  projectName: string;
  transactionTypeId: string;
  transactionTypeName: string;
  direction: 'credit' | 'debit';
  categoryId: string;
  categoryName: string;
  bookingCount: number;
};

/** Normalizes comparison keys only; the display and persisted labels stay literal. */
export function categoryDuplicateKey(label: string): string {
  return label.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('nl');
}

export function previewCategoryDuplicates(usage: CategoryUsage[], hints: SemanticAliasHint[] = []) {
  const scopes = new Map<string, CategoryUsage[]>();
  const categoryScopes = new Map<string, Set<string>>();
  const sortText = (a: string, b: string) => a.localeCompare(b, 'nl') || (a < b ? -1 : a > b ? 1 : 0);

  for (const row of usage) {
    // A type can be direction-neutral; use the authoritative bank direction.
    const scopeKey = JSON.stringify([row.projectId, row.transactionTypeId, row.direction]);
    const scopeRows = scopes.get(scopeKey) ?? [];
    scopeRows.push(row);
    scopes.set(scopeKey, scopeRows);

    const otherScopes = categoryScopes.get(row.categoryId) ?? new Set<string>();
    otherScopes.add(scopeKey);
    categoryScopes.set(row.categoryId, otherScopes);
  }

  type CategoryEvidence = {
    id: string;
    label: string;
    bookingCount: number;
    usedInOtherScopes: boolean;
  };
  type Candidate = { kind: 'FORMAT_VARIANT' | 'SEMANTIC_HINT'; labels: CategoryEvidence[] };

  const hintsByKeys = new Map<string, [string, string]>();
  for (const hint of hints) {
    const keys = [categoryDuplicateKey(hint.left), categoryDuplicateKey(hint.right)].sort(sortText) as [string, string];
    if (keys[0] && keys[1] && keys[0] !== keys[1]) hintsByKeys.set(JSON.stringify(keys), keys);
  }

  return {
    dryRun: true as const,
    writesPerformed: false as const,
    scopes: [...scopes.entries()].sort(([a], [b]) => sortText(a, b)).map(([, rows]) => {
      const first = rows[0];
      const labels = rows.map((row): CategoryEvidence => ({
        id: row.categoryId,
        label: row.categoryName,
        bookingCount: row.bookingCount,
        usedInOtherScopes: (categoryScopes.get(row.categoryId)?.size ?? 0) > 1,
      })).sort((a, b) => sortText(a.label, b.label) || sortText(a.id, b.id));

      const grouped = new Map<string, CategoryEvidence[]>();
      for (const label of labels) {
        const key = categoryDuplicateKey(label.label);
        if (!key) continue;
        const matching = grouped.get(key) ?? [];
        matching.push(label);
        grouped.set(key, matching);
      }

      const candidates: Candidate[] = [...grouped.values()]
        .filter((members) => members.length > 1)
        .map((members) => ({ kind: 'FORMAT_VARIANT', labels: members }));

      for (const [left, right] of [...hintsByKeys.values()].sort(([a, b], [c, d]) => sortText(a, c) || sortText(b, d))) {
        if (grouped.has(left) && grouped.has(right)) {
          candidates.push({ kind: 'SEMANTIC_HINT', labels: [...grouped.get(left)!, ...grouped.get(right)!] });
        }
      }

      return {
        project: { id: first.projectId, label: first.projectName },
        transactionType: { id: first.transactionTypeId, label: first.transactionTypeName },
        direction: first.direction === 'credit' ? 'income' as const : 'expense' as const,
        bookingCount: labels.reduce((sum, label) => sum + label.bookingCount, 0),
        labels,
        candidates,
      };
    }),
  };
}

/**
 * Read current booking usage, not transactions, identities, decision history, or
 * report artifacts. A single parameterized aggregate avoids transferring
 * individual historical bookings and keeps scope counts internally consistent.
 * Never turn these scoped findings into unscoped normalization mappings.
 */
export async function getCategoryDuplicatePreview(
  db: Pick<PrismaClient, '$queryRaw'>,
  workspaceId: string,
  hints: SemanticAliasHint[] = [],
) {
  const rows = await db.$queryRaw<CategoryUsage[]>(Prisma.sql`
    SELECT
      b."projectId", p.name AS "projectName",
      b."transactionTypeId", tt."literalName" AS "transactionTypeName",
      t.direction, b."categoryId", c.name AS "categoryName",
      count(*)::int AS "bookingCount"
    FROM "TransactionBooking" b
    JOIN "Transaction" t ON t.id = b."transactionId"
    JOIN "Project" p ON p.id = b."projectId" AND p."workspaceId" = b."workspaceId"
    JOIN "TransactionType" tt ON tt.id = b."transactionTypeId" AND tt."workspaceId" = b."workspaceId"
    JOIN "Category" c ON c.id = b."categoryId" AND c."workspaceId" = b."workspaceId"
    WHERE b."workspaceId" = ${workspaceId} AND c."isActive" = true
    GROUP BY b."projectId", p.name, b."transactionTypeId", tt."literalName", t.direction, b."categoryId", c.name
  `);
  return previewCategoryDuplicates(rows, hints);
}
