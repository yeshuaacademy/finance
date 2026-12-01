# Monthly ING source preflight

The read-only preflight accepts an original ING CSV and independent, trusted
bank-source controls for one finalized calendar month. It checks the configured
account, month in Europe/Amsterdam, every transaction's period and account,
transaction count, running balance, and opening and closing balances. It returns
only the month, row count and SHA-256 of the exact source bytes. It does not import,
store, classify, or email anything.

Build with `npm run build:server`. With `FINANCE_BANK_ACCOUNT_IDENTIFIER` set in the
local process environment independently of the manifest, run:

```sh
node dist/server/cli/preflightMonthlyBankStatement.js YYYY-MM /private/statement.csv /private/bank-controls.json
```

The manifest needs `accountIdentifier`, `month` (YYYY-MM), `finalized` (boolean),
`transactionCount` (integer), and `openingBalanceMinor` and `closingBalanceMinor`
(decimal strings in euro cents). Do not manufacture these values from the same
CSV: this tool cannot authenticate its own inputs or detect a source that lies
about completeness. Access to trusted original statement delivery and controls
must be provisioned separately. Never put source files or manifests in Git.

The scheduled importer is not enabled. Before wiring a provider, establish
how it proves statement finalization, retrieves independent period controls,
handles revoked consent, and retains the original statement in the existing
audited import flow. A transaction-only feed is not itself a monthly statement.
