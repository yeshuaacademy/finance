import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MAX_BANK_STATEMENT_BYTES, preflightMonthlyBankStatement } from '../../server/services/monthlyBankStatementPreflight';

const account = 'NL00INGB0000000000';
const headers = 'Date;Name / Description;Account;Debit/credit;Amount (EUR);Resulting balance';
const row1 = `2026-11-03;Example 1;${account};Credit;5,00;105,00`;
const row2 = `2026-11-24;Example 2;${account};Debit;2,00;103,00`;
const file = (...rows: string[]) => Buffer.from([headers, ...rows, ''].join('\n'));
const csv = file(row1, row2);
const controls = {
  accountIdentifier: account,
  month: '2026-11',
  finalized: true,
  transactionCount: 2,
  openingBalanceMinor: '10000',
  closingBalanceMinor: '10300',
};
const base = {
  csv,
  controls,
  expectedMonth: '2026-11',
  expectedAccountIdentifier: 'nl00 ingb 0000 0000 00',
  now: new Date('2026-11-30T23:00:00Z'),
};

describe('monthly bank statement preflight', () => {
  it('accepts a reconciled November file without requiring transactions on the first or last day', async () => {
    await expect(preflightMonthlyBankStatement(base)).resolves.toEqual({
      result: 'validated-source',
      month: '2026-11',
      rowCount: 2,
      sha256: createHash('sha256').update(csv).digest('hex'),
    });
  });

  it('accepts newest-first bank order, including reversed same-day entries, without changing source bytes', async () => {
    const sameDayFirst = row1.replace('2026-11-03', '2026-11-24');
    const newestFirst = file(row2, sameDayFirst);
    await expect(preflightMonthlyBankStatement({ ...base, csv: newestFirst })).resolves.toMatchObject({
      sha256: createHash('sha256').update(newestFirst).digest('hex'),
    });
  });

  it('rejects out-of-order dates rather than repairing them by sorting', async () => {
    const row3 = `2026-11-30;Example 3;${account};Credit;1,00;104,00`;
    await expect(preflightMonthlyBankStatement({
      ...base, csv: file(row1, row3, row2),
      controls: { ...controls, transactionCount: 3, closingBalanceMinor: '10400' },
    })).rejects.toMatchObject({ code: 'running-balance' });
  });

  it('rejects unfinished months using the Amsterdam calendar', async () => {
    await expect(preflightMonthlyBankStatement({ ...base, now: new Date('2026-11-30T22:59:59Z') }))
      .rejects.toMatchObject({ code: 'open-month' });
    await expect(preflightMonthlyBankStatement({ ...base, controls: { ...controls, finalized: false } }))
      .rejects.toMatchObject({ code: 'open-month' });
  });

  it('rejects a provider account mismatch or a row from a different account', async () => {
    await expect(preflightMonthlyBankStatement({ ...base, controls: { ...controls, accountIdentifier: 'NL01INGB0000000001' } }))
      .rejects.toMatchObject({ code: 'account-mismatch' });
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1, row2.replace(account, 'NL01INGB0000000001')) }))
      .rejects.toMatchObject({ code: 'account-mismatch' });
  });

  it('rejects wrong period rows and discrepant manifest months or counts', async () => {
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1, row2.replace('2026-11-', '2026-10-')) }))
      .rejects.toMatchObject({ code: 'outside-month' });
    await expect(preflightMonthlyBankStatement({ ...base, controls: { ...controls, month: '2026-10' } }))
      .rejects.toMatchObject({ code: 'controls' });
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1) }))
      .rejects.toMatchObject({ code: 'row-count' });
  });

  it('rejects balance discrepancies, missing balances and unknown directions', async () => {
    await expect(preflightMonthlyBankStatement({ ...base, controls: { ...controls, closingBalanceMinor: '10301' } }))
      .rejects.toMatchObject({ code: 'balance-mismatch' });
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1, row2.replace('103,00', '103,01')) }))
      .rejects.toMatchObject({ code: 'running-balance' });
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1, row2.replace('103,00', '')) }))
      .rejects.toMatchObject({ code: 'running-balance' });
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1.replace('Credit', 'Unknown'), row2) }))
      .rejects.toMatchObject({ code: 'invalid-direction' });
  });

  it('rejects broken dates/amounts without crashing or logging the row, and caps source size', async () => {
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1.replace('2026-11-03', '2026-11-99'), row2) }))
      .rejects.toThrow(/^Monthly bank statement preflight failed: invalid-csv$/);
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(row1.replace('5,00', 'invalid'), row2) }))
      .rejects.toThrow(/^Monthly bank statement preflight failed: invalid-csv$/);
    await expect(preflightMonthlyBankStatement({ ...base, csv: Buffer.alloc(MAX_BANK_STATEMENT_BYTES + 1) }))
      .rejects.toMatchObject({ code: 'source-size' });
  });

  it('requires independently attested zero activity and identical balances for an empty month', async () => {
    const noActivityControls = { ...controls, transactionCount: 0, closingBalanceMinor: controls.openingBalanceMinor };
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(), controls: noActivityControls }))
      .resolves.toMatchObject({ rowCount: 0 });
    await expect(preflightMonthlyBankStatement({ ...base, csv: file() }))
      .rejects.toMatchObject({ code: 'row-count' });
    await expect(preflightMonthlyBankStatement({ ...base, csv: file(), controls: { ...noActivityControls, closingBalanceMinor: '0' } }))
      .rejects.toMatchObject({ code: 'balance-mismatch' });
  });
});
