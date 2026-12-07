# Settlement simulation and Monnify readiness

## What this release does

Vendor and rider earnings remain sourced from the existing double-entry ledger. Migration `0137_simulated_settlements.sql` adds private payout profiles, masked account history, one-time allocation of ledger earnings to a preview, and an auditable simulation lifecycle. Migration `0138_scheduled_settlements.sql` adds durable scheduled preview runs and worker recovery. These migrations do not call Monnify, change a ledger balance, create a payout transaction, or initiate a bank transfer. `simulated_verified` and simulation statuses are internal demo values only.

The original `0125`/`0136` discrepancy was traced to branch divergence. Migrations `0126` and `0128`–`0136` were restored byte-for-byte from the sandbox branch; `0127` is absent from all inspected refs and its intent remains unresolved. See [migration findings](settlement-migration-findings.md) and the [Phase 3 release report](settlement-phase-3-release-readiness.md). Do not apply this chain to a shared database until the isolated clean-chain test passes.

## Monnify disbursement requirements before production work

Monnify's current [single transfer](https://developers.monnify.com/docs/disbursements/single-transfers) and [bulk transfer](https://developers.monnify.com/docs/disbursements/bulk-transfers) guides say disbursements are not enabled by default and require account approval. Request access from the Monnify dashboard and confirm regulatory eligibility. Live requests require the server's static egress IP address to be whitelisted; requests from other IPs are rejected. The guides also state that OTP authorization is enabled by default in Sandbox and Live. Any request to change that control requires an explicit security review and approval from Monnify.

Keep Sandbox and Live as separate deployments with separate API keys, secret keys, contract codes, callback URLs, and payout ledgers. Store credentials only in the server secret manager. Do not put them in the rider or vendor apps, browser bundles, repository, logs, or support tools. Confirm the correct Live contract code and available Monnify wallet funding before any approved pilot.

Have the business administrator confirm the production settlement account, current transfer fees, minimum and maximum transfer amounts, batch limits, daily limits, and any account-level restrictions with Monnify. Record the approved limits in the finance policy and test both boundary cases in Sandbox; do not assume that limits or fees are the same across accounts or environments.

Before transfer submission, use Monnify's bank list and Name Enquiry APIs to validate the destination and use the returned account name and bank code. Re-run this check after a beneficiary changes account details. Do not treat the app's simulated account check as a real account-name verification.

Configure the relevant Transaction Completion, Disbursement, Refund, and Settlement webhook URLs in the Monnify dashboard. The [webhook guide](https://developers.monnify.com/docs/webhooks) requires IP allowlisting, signature validation, duplicate-notification handling, and a prompt HTTP acknowledgement before lengthy processing. Its production webhook signature instructions differ from the separate [transaction-validation callback](https://developers.monnify.com/docs/disbursements/transaction-validation) instructions; implement and test each event endpoint against its own current Monnify contract instead of assuming one header or algorithm applies to all callbacks. Sandbox webhook signatures may be absent, so sandbox behavior cannot validate production signature handling.

Make transfer references unique and idempotent. Treat initial or pending responses as unresolved, and reconcile final outcomes through authenticated status lookup and signed, deduplicated webhooks. A failed or reversed provider result needs a durable audit event and reconciliation path; it must not be represented as a successful payout. Never convert simulation transitions into real ledger postings.

## Pilot test sequence

1. Complete integration and security review using Sandbox credentials only.
2. Test account Name Enquiry, single transfers, duplicate references, timeouts, OTP authorization, failed transfers, reversals, webhook signature rejection, duplicate webhook delivery, and status reconciliation.
3. Confirm every Sandbox test is recorded outside the real payout ledger and that an event replay cannot pay twice.
4. Obtain explicit finance, security, operations, and Monnify approval for any Live pilot. Confirm the approved static IP, production credentials, callback URLs, alerting, wallet funding, limits, and rollback owner.
5. If a Live test payout is approved, use a documented low-value test beneficiary and amount, confirm the result from both Monnify's final status and the beneficiary bank, reconcile the ledger once, and retain the audit record.

No Live payout or real beneficiary validation was performed for this implementation.
