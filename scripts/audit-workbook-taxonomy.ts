import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import * as XLSX from 'xlsx';
import { auditWorkbookTaxonomy, type WorkbookLabelAlias } from '../lib/import/workbookTaxonomyAudit';

const args = process.argv.slice(2);
let aliases: WorkbookLabelAlias[] = [];
if (args[0] === '--aliases') {
  const planPath = args[1];
  if (!planPath) throw new Error('Missing local alias plan');
  const plan: unknown = JSON.parse(readFileSync(planPath, 'utf8'));
  if (!Array.isArray(plan)) throw new Error('Local alias plan must be an array');
  aliases = plan;
  args.splice(0, 2);
}
if (args.length < 6 || args.length % 3 !== 0) {
  throw new Error('Provide triples of file, sheet, expected SHA-256: original first, followed by annual workbooks.');
}
const sources = [];
for (let index = 0; index < args.length; index += 3) {
  const [file, name, hash] = args.slice(index, index + 3) as [string, string, string];
  const buffer = readFileSync(file);
  if (!/^[0-9a-f]{64}$/.test(hash) || createHash('sha256').update(buffer).digest('hex') !== hash) {
    throw new Error(`Source verification failed for ${basename(file)}`);
  }
  const sheet = XLSX.read(buffer, { type: 'buffer' }).Sheets[name];
  if (!sheet) throw new Error(`Missing requested sheet in ${basename(file)}`);
  const headers = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 })[0] ?? [];
  const expected = ['Date', 'Account', 'Name / Description', 'Debit/credit', 'Amount (EUR)',
    ...(index === 0 ? ['Categorie', 'bestemming'] : ['Klant', 'Type', 'Category'])];
  if (expected.some((header) => headers.filter((value) => value === header).length !== 1)) {
    throw new Error(`Invalid taxonomy columns in ${basename(file)}`);
  }
  sources.push({ id: basename(file), rows: XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null }) });
}
const [original, ...annual] = sources;
if (!original) throw new Error('Original workbook missing');
process.stdout.write(JSON.stringify(auditWorkbookTaxonomy(original, annual, aliases), null, 2) + '\n');
