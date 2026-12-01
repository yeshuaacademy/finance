# Monthly workflow pilot

This is an isolated implementation slice, not a production rollout. Use
synthetic statements and mailboxes for verification. The existing Clerk-only
finance app remains the sole intended place for source statements and reports.

| Step | Current implementation | Required before activation |
| --- | --- | --- |
| Source validation | Read-only finalized ING CSV preflight for an independently configured account and independent period controls; checks original bytes, balance chain, month and count. | Verify this organization's approved ING delivery option supplies the original file and trusted controls. No credential capture or browser scraping. |
| Categorization and close | Guided month dashboard opens the existing import, review, reconciliation and report tools. Reuse deterministic rules and protected review confirmation. | Verify the new intake actually uses the existing audited import and deduplication contract. Never auto-book a fuzzy suggestion. |
| Owner preview | Server-side plan derives an owner-only exact-version preview and delivery key. | Use trusted workspace settings and persist the owner-only outbound claim and receipt. Confirm the sender and owner address with the owner. |
| Administrator distribution | Server guard requires the authenticated owner, a successful matching preview receipt, unchanged artifacts and exactly two verified administrator recipients; approval and pending dispatch can be staged atomically. | Wire a private approval route and a delivery worker with a durable send claim; verify recipient identities and test error/revocation paths. No automatic release on elapsed time. |

No bank connection, new scheduled import, automatic ledger posting, or mail
delivery is enabled by these changes. Before any rollout, rehearse the whole
month using a finalized synthetic ING source and owned test recipients, then
confirm the exact production deployment, consent and send policy.

## Categorization before the bank feed (December 1)

The review UI labels evidence and conflicts instead of displaying invented
percentages. The current matcher is deterministic. A frozen 2024-to-2025
holdout found 180 of 413 exact project/type/category combinations top-ranked;
192 of 413 correct combinations were absent from frozen training history.
Do not promote similarity scores or defaults to automatic booking; keep
approved deterministic rules, refresh evidence from reviewed corrections and
require a separately measured high-precision gate for any broader automation.

Two authenticated, read-only operator previews are available at
`POST /api/operator/category-duplicates/preview` and
`GET /api/operator/retrospective-category-review`. The first identifies
case/whitespace variants and explicitly supplied synonym candidates within
project, type and bank direction. The second proposes exact older matches
to a later confirmed correction; ambiguous matches are held, locked periods
are identified, and the proposed change leaves bank amounts unchanged.
Neither preview applies a merge or rewrites history.

Combined local finance and categorization validation: server build succeeded;
2,137 tests passed, five skipped, with a disposable localhost database.

## November 2026 close and recurring operation

On December 1, a production read-only check confirmed September and October
have complete statement coverage and all 30 and 38 transactions booked,
respectively. November had no posted transactions or statement coverage.
Production is still on the existing main build, not this pilot. The local
finance archive has an intake folder for November; no November export was
available at this check.

The existing first-of-month 10:00 Europe/Lisbon task now initiates the
preceding month workflow, rather than only reminding the owner. It must resume
using the existing app's persisted month state. Do not book or release a
partial month. For November, require the original November 1–30 ING export
and independent bank controls; verify the opening against the accepted
October close before importing. If source delivery or the guarded report
path is unavailable, report the exact blocker rather than treating a scheduled
wake as successful automation.

For intake automation, check whether the organization is eligible for
[ING InsideBusiness Connect statement delivery](https://www.ingwb.com/en/payments-and-collections/account-reporting-format-specifications)
with read-only CAMT.053 access. Validate day-statement coverage and balances
for the whole month if the feed is daily. Do not assume InsideBusiness support
for a Mijn ING Zakelijk account or confuse a PSD2 transaction-only feed with
a finalized account statement. Use an owner-authorized manual export to the
trusted archive until an approved provider passes the preflight.
