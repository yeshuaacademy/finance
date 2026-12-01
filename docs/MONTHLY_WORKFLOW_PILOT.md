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
