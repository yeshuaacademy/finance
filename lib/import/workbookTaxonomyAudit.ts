import { parseDate, toMinorUnits, normalizeAccountIdentifier } from './normalizers';

type Row = Record<string, unknown>;
type Source = { id: string; rows: Row[] };
type Format = 'original' | 'annual';
export type WorkbookLabelAlias = {
  source: string;
  direction: 'credit' | 'debit';
  from: string[];
  to: string[];
  reason: 'FORMAT' | 'CLEAR_SYNONYM' | 'TYPO' | 'MISPLACED_LABEL';
};

function label(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
const compact = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
const key = (value: string) => compact(value).toLocaleLowerCase('nl');
const group = <T>(values: T[], by: (item: T) => string) => {
  const result = new Map<string, T[]>();
  for (const value of values) {
    const k = by(value);
    const list = result.get(k) ?? [];
    list.push(value);
    result.set(k, list);
  }
  return result;
};
const sortedUnique = (values: string[]) => [...new Set(values)].sort();

function read(source: Source, format: Format) {
  return source.rows.flatMap((row) => {
    const date = parseDate(row.Date);
    const direction = key(label(row['Debit/credit']));
    const amount = toMinorUnits(row['Amount (EUR)']);
    const account = normalizeAccountIdentifier(label(row.Account));
    const description = compact(label(row['Name / Description']));
    if (!date || (direction !== 'credit' && direction !== 'debit') || amount == null || !account || !description) return [];
    const amountCents = amount < 0n ? -amount : amount;
    // Keep transaction identity in memory only. Do not match on labels or on an amount/date alone.
    const identity = JSON.stringify([date.toISOString(), direction, String(amountCents), account,
      compact(label(row.Counterparty)), description, compact(label(row.Code)),
      compact(label(row.Notifications ?? row.Notification))]);
    const labels = format === 'original'
      ? [label(row.Categorie), label(row.bestemming)]
      : [label(row.Klant), label(row.Type), label(row.Category)];
    return [{ direction, identity, labels, amountCents }];
  });
}

function formatVariants(rows: ReturnType<typeof read>) {
  const byScope = group(rows, (row) => JSON.stringify([row.direction, ...row.labels.slice(0, -1).map(key)]));
  return [...byScope].flatMap(([scope, entries]) =>
    [...group(entries, (entry) => key(entry.labels.at(-1)!))].flatMap(([k, variants]) => {
      const literals = sortedUnique(variants.map((row) => row.labels.at(-1)!));
      return k && literals.length > 1 ? [{
        scope: JSON.parse(scope), labels: literals.map((literal) => ({
          label: literal, count: variants.filter((row) => row.labels.at(-1) === literal).length,
        })),
      }] : [];
    }));
}

type ParsedRow = ReturnType<typeof read>[number];

function previewCleanup(source: Source, format: Format, plan: WorkbookLabelAlias[]) {
  const raw = read(source, format);
  const scope = (direction: string, labels: string[]) => JSON.stringify([direction, ...labels]);
  const aliases = new Map<string, WorkbookLabelAlias>();
  for (const entry of plan) {
    const length = format === 'original' ? 2 : 3;
    if (!Array.isArray(entry.from) || !Array.isArray(entry.to)
        || entry.from.length !== length || entry.to.length !== length
        || !entry.from.every((value) => typeof value === 'string') || !entry.from.some(key)
        || !entry.to.every((value) => typeof value === 'string' && key(value))
        || (entry.direction !== 'credit' && entry.direction !== 'debit')
        || !['FORMAT', 'CLEAR_SYNONYM', 'TYPO', 'MISPLACED_LABEL'].includes(entry.reason)) {
      throw new Error('Invalid scoped workbook label alias');
    }
    const last = length - 1;
    const origin = scope(entry.direction, entry.from);
    if (origin === scope(entry.direction, entry.to) || aliases.has(origin)) {
      throw new Error('Duplicate or no-op workbook label alias');
    }
    if (entry.reason === 'FORMAT' && entry.from.some((part, index) => key(part) !== key(entry.to[index]!))) {
      throw new Error('Formatting alias must keep the same normalized labels');
    }
    if (entry.reason !== 'MISPLACED_LABEL' && entry.from.slice(0, last).some((part, index) => part !== entry.to[index])) {
      throw new Error('Alias must stay in the same project and type');
    }
    if (entry.reason === 'MISPLACED_LABEL' && (format !== 'original' || key(entry.from[1]!) ||
        key(entry.from[0]!) !== key(entry.to.join(' ')))) {
      throw new Error('Misplaced label must split an original, combined cell without changing its words');
    }
    if ((entry.reason === 'CLEAR_SYNONYM' || entry.reason === 'MISPLACED_LABEL')
        && !raw.some((row) => scope(row.direction, row.labels) === scope(entry.direction, entry.to))) {
      throw new Error('Alias target has no corroborating row in its source and bank direction');
    }
    aliases.set(origin, entry);
  }
  for (const entry of aliases.values()) {
    if (aliases.has(scope(entry.direction, entry.to))) throw new Error('Chained workbook label alias');
  }
  const touched = new Map<string, number>();
  const cleaned = raw.map((row) => {
    const origin = scope(row.direction, row.labels);
    const alias = aliases.get(origin);
    if (!alias) return row;
    touched.set(origin, (touched.get(origin) ?? 0) + 1);
    return { ...row, labels: [...alias.to] };
  });
  const control = (rows: ParsedRow[]) => JSON.stringify(['credit', 'debit'].map((direction) => {
    const subset = rows.filter((row) => row.direction === direction);
    return [subset.length, String(subset.reduce((total, row) => total + row.amountCents, 0n))];
  }));
  const unchanged = control(raw) === control(cleaned) &&
    raw.every((row, i) => row.identity === cleaned[i]?.identity);
  if (!unchanged || touched.size !== aliases.size) throw new Error('Cleanup failed preserved-data or unused-alias check');
  return {
    cleaned,
    summary: {
      source: source.id,
      transactionIdentitiesAndExactTotalsUnchanged: unchanged,
      changedRows: [...touched.values()].reduce((sum, count) => sum + count, 0),
      changes: [...aliases].map(([origin, entry]) => ({ ...entry, rows: touched.get(origin)! })),
    },
  };
}

export function auditWorkbookTaxonomy(original: Source, annual: Source[], aliases: WorkbookLabelAlias[] = []) {
  const matchingIds = [original, ...annual].map((s) => s.id);
  if (new Set(matchingIds).size !== matchingIds.length || aliases.some((entry) => !entry || !matchingIds.includes(entry.source))) {
    throw new Error('Workbook label aliases must name a unique source in this audit');
  }
  const originalReview = previewCleanup(original, 'original', aliases.filter((entry) => entry.source === original.id));
  const annualReviews = annual.map((source) => previewCleanup(source, 'annual', aliases.filter((entry) => entry.source === source.id)));
  const originalRows = originalReview.cleaned;
  const originalByIdentity = group(originalRows, (row) => row.identity);
  const oldPairs = group(originalRows.filter((r) => r.labels.every(key)),
    (r) => JSON.stringify([r.direction, ...r.labels.map(key)]));
  const later = annualReviews.flatMap((review) => review.cleaned);
  const laterByIdentity = group(later, (row) => row.identity);
  const uniqueLinks = [...originalByIdentity].flatMap(([identity, old]) => {
    const current = laterByIdentity.get(identity);
    return old.length === 1 && current?.length === 1 ? [{ original: old[0]!, annual: current[0]! }] : [];
  });
  const matrix = [...oldPairs].map(([, members]) => {
    const matched = uniqueLinks.filter((link) => members.includes(link.original));
    const targets = group(matched.filter((link) => link.annual.labels.every(key)),
      (link) => JSON.stringify(link.annual.labels.map(key)));
    return {
      direction: members[0]!.direction,
      originalLabels: members[0]!.labels.map((_, idx) => sortedUnique(members.map((r) => r.labels[idx]!))),
      originalCount: members.length,
      linkedCount: matched.length,
      proposedMappings: [...targets.values()].map((links) => ({
        labels: links[0]!.annual.labels.map((_, idx) => sortedUnique(links.map((r) => r.annual.labels[idx]!))),
        count: links.length,
      })),
      disposition: targets.size > 1 ? 'CONFLICT' : targets.size === 1 ? 'REVIEW_ONLY' : 'NO_EVIDENCE',
    };
  });
  const summary = (input: Source, rows: ReturnType<typeof read>) => ({
    id: input.id, validRows: rows.length, ignoredRows: input.rows.length - rows.length,
    completeLabels: rows.filter((row) => row.labels.every(key)).length,
    variants: formatVariants(rows),
  });
  return {
    dryRun: true, writesPerformed: false,
    original: summary(original, read(original, 'original')),
    annual: annual.map((source) => summary(source, read(source, 'annual'))),
    combinedAnnualVariants: formatVariants(annual.flatMap((source) => read(source, 'annual'))),
    cleanup: {
      sources: [originalReview.summary, ...annualReviews.map((review) => review.summary)],
      cleanedOriginalCompleteLabels: originalRows.filter((row) => row.labels.every(key)).length,
      remainingAnnualFormatVariants: formatVariants(later).length,
    },
    uniquelyLinked: uniqueLinks.length,
    ambiguousOriginalRows: [...originalByIdentity].reduce((sum, [identity, old]) =>
      sum + (laterByIdentity.has(identity) && (old.length > 1 || laterByIdentity.get(identity)!.length > 1) ? old.length : 0), 0),
    matrix,
  };
}
