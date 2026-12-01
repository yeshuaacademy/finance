import { createReadStream } from 'node:fs';
import {
  BankStatementPreflightError,
  MAX_BANK_STATEMENT_BYTES,
  preflightMonthlyBankStatement,
} from '../services/monthlyBankStatementPreflight';

const readBounded = async (path: string, limit: number): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (size > limit) throw new Error('Input exceeds size limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
};

const main = async () => {
  const [expectedMonth, csvPath, controlPath, ...extra] = process.argv.slice(2);
  const expectedAccountIdentifier = process.env.FINANCE_BANK_ACCOUNT_IDENTIFIER;
  if (!expectedMonth || !csvPath || !controlPath || extra.length || !expectedAccountIdentifier) {
    console.error('Set FINANCE_BANK_ACCOUNT_IDENTIFIER and pass YYYY-MM statement.csv bank-controls.json.');
    process.exitCode = 2;
    return;
  }

  try {
    const [csv, manifest] = await Promise.all([
      readBounded(csvPath, MAX_BANK_STATEMENT_BYTES),
      readBounded(controlPath, 4096),
    ]);
    const result = await preflightMonthlyBankStatement({
      csv,
      controls: JSON.parse(manifest.toString('utf8')),
      expectedMonth,
      expectedAccountIdentifier,
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    // Don't print raw inputs, account identifiers, paths, or parser messages.
    console.error(error instanceof BankStatementPreflightError ? error.message : 'Unable to read or decode preflight inputs.');
    process.exitCode = 1;
  }
};

void main();
