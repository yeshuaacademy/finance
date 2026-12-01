import { checkRunningBalanceContinuity, computeHistoricalTotals } from '../../lib/import/historicalControls';
import { parseHistoricalIngCsvStatement } from '../../lib/import/ingCsvParser';
import { normalizeAccountIdentifier } from '../../lib/import/normalizers';
import { hashSourceContent } from './statementControlService';

export const MAX_BANK_STATEMENT_BYTES = 10 * 1024 * 1024;

export type BankStatementControls = {
  accountIdentifier: string;
  month: string;
  finalized: boolean;
  transactionCount: number;
  openingBalanceMinor: string;
  closingBalanceMinor: string;
};

type PreflightErrorCode = 'controls' | 'open-month' | 'source-size' | 'invalid-csv'
  | 'account-mismatch' | 'outside-month' | 'row-count' | 'invalid-direction' | 'running-balance' | 'balance-mismatch';

export class BankStatementPreflightError extends Error {
  constructor(public readonly code: PreflightErrorCode) {
    super(`Monthly bank statement preflight failed: ${code}`);
    this.name = 'BankStatementPreflightError';
  }
}

const monthPattern = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;
const minorUnitsPattern = /^-?(?:0|[1-9]\d{0,17})$/;
const ibanPattern = /^NL\d{2}INGB\d{10}$/;

const accountKey = (account: unknown): string =>
  typeof account === 'string' ? normalizeAccountIdentifier(account) : '';

const dutchMonth = (date: Date): string => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric', month: '2-digit', timeZone: 'Europe/Amsterdam',
  }).formatToParts(date);
  return `${parts.find(({ type }) => type === 'year')!.value}-${parts.find(({ type }) => type === 'month')!.value}`;
};

/**
 * Checks the exact source bytes against independently supplied controls from a
 * trusted bank source. This does not establish source authenticity, persist
 * bytes, classify/book transactions, close a period, or send a report.
 */
export const preflightMonthlyBankStatement = async (input: {
  csv: Uint8Array;
  expectedMonth: string;
  expectedAccountIdentifier: string;
  controls: BankStatementControls;
  now?: Date;
}) => {
  const { controls, expectedMonth, expectedAccountIdentifier, now = new Date() } = input;
  const expectedAccount = accountKey(expectedAccountIdentifier);
  if (!controls || !monthPattern.test(expectedMonth) || !ibanPattern.test(expectedAccount)
      || !Number.isSafeInteger(controls.transactionCount) || controls.transactionCount < 0
      || typeof controls.openingBalanceMinor !== 'string' || !minorUnitsPattern.test(controls.openingBalanceMinor)
      || typeof controls.closingBalanceMinor !== 'string' || !minorUnitsPattern.test(controls.closingBalanceMinor)
      || !monthPattern.test(controls.month) || controls.month !== expectedMonth
      || !Number.isFinite(now.getTime())) {
    throw new BankStatementPreflightError('controls');
  }
  if (accountKey(controls.accountIdentifier) !== expectedAccount) {
    throw new BankStatementPreflightError('account-mismatch');
  }
  if (controls.finalized !== true || expectedMonth >= dutchMonth(now)) {
    throw new BankStatementPreflightError('open-month');
  }
  if (!input.csv.length || input.csv.length > MAX_BANK_STATEMENT_BYTES) {
    throw new BankStatementPreflightError('source-size');
  }

  const bytes = Buffer.from(input.csv);
  let rows: Awaited<ReturnType<typeof parseHistoricalIngCsvStatement>>['rows'];
  try {
    rows = (await parseHistoricalIngCsvStatement(bytes)).rows;
  } catch {
    // Parser errors can include raw statement content. Never emit them here.
    throw new BankStatementPreflightError('invalid-csv');
  }

  if (rows.some((row) => accountKey(row.accountIdentifier) !== expectedAccount)) {
    throw new BankStatementPreflightError('account-mismatch');
  }
  if (rows.some((row) => row.date.toISOString().slice(0, 7) !== expectedMonth)) {
    throw new BankStatementPreflightError('outside-month');
  }
  if (rows.length !== controls.transactionCount) {
    throw new BankStatementPreflightError('row-count');
  }
  if (rows.some((row) => !/^(?:debit|credit)$/i.test(String(row.rawRow['Debit/credit'])))) {
    throw new BankStatementPreflightError('invalid-direction');
  }

  // ING may emit the entire statement newest-first, including the order
  // within a day. Only consider the original file order or its full reverse.
  // Never permute rows to manufacture a matching balance chain.
  const orders = [[...rows], [...rows].reverse()].filter((ordered) =>
    ordered.every((row, i) => i === 0 || ordered[i - 1]!.date <= row.date));
  const continuous = orders.filter((ordered) =>
    checkRunningBalanceContinuity(ordered).every((check) => check.valid));
  if (!continuous.length) throw new BankStatementPreflightError('running-balance');

  const bankOpening = BigInt(controls.openingBalanceMinor);
  const bankClosing = BigInt(controls.closingBalanceMinor);
  if (!continuous.some((ordered) => {
    if (!ordered.length) return bankOpening === bankClosing;
    const totals = computeHistoricalTotals(ordered);
    return totals.openingBalanceMinor === bankOpening && totals.closingBalanceMinor === bankClosing;
  })) throw new BankStatementPreflightError('balance-mismatch');

  return {
    result: 'validated-source' as const,
    month: expectedMonth,
    sha256: hashSourceContent(bytes),
    rowCount: rows.length,
  };
};
