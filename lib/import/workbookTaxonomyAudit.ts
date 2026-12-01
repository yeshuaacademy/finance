import { parseDate, toMinorUnits, normalizeAccountIdentifier } from './normalizers';

type Row = Record<string, unknown>;
type Source = { id: string; rows: Row[] };
type Format = 'original' | 'annual';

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
    return [{ direction, identity, labels }];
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

export function auditWorkbookTaxonomy(original: Source, annual: Source[]) {
  const originalRows = read(original, 'original');
  const originalByIdentity = group(originalRows, (row) => row.identity);
  const oldPairs = group(originalRows.filter((r) => r.labels.every(key)),
    (r) => JSON.stringify([r.direction, ...r.labels.map(key)]));
  const later = annual.flatMap((source) => read(source, 'annual'));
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
    original: summary(original, originalRows),
    annual: annual.map((source) => summary(source, read(source, 'annual'))),
    combinedAnnualVariants: formatVariants(later),
    uniquelyLinked: uniqueLinks.length,
    ambiguousOriginalRows: [...originalByIdentity].reduce((sum, [identity, old]) =>
      sum + (laterByIdentity.has(identity) && (old.length > 1 || laterByIdentity.get(identity)!.length > 1) ? old.length : 0), 0),
    matrix,
  };
}
