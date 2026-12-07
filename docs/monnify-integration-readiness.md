# Monnify integration readiness report

**Audience:** authorized KiaKia business administrator and payment integration team
**Status:** design and simulation only. Real-money transfers remain disabled.

## Current state

Settlement previews aggregate released vendor and rider earnings from the ledger, retain source-entry allocations and run history, and display simulation status in the vendor, rider and admin interfaces. Schedule controls are separate for vendors and riders and use Africa/Lagos time. Scheduled policies start disabled. No transfer request, provider debit, disbursement credential or production payout ledger posting is part of the scheduled worker.

The existing inbound payment flow has server-side receipt and webhook checks. That protects order-payment capture; it does not provide a Monnify disbursement integration. The scheduled settlement tables and simulation notifications must not be treated as proof that a bank transfer happened.

## Provider requirements to close

Monnify's current transfer documentation says disbursement access must be enabled and reviewed, live requests must come from a whitelisted static IP, and the recipient name should be obtained through Name Enquiry and included in the transfer. Its API reference also notes that transfers are subject to regulatory requirements and directs merchants to contact Monnify for access. Confirm the current contract, account limits, currencies, approval path and production access directly with Monnify before implementation. [Single Transfers](https://developers.monnify.com/docs/disbursements/single-transfers), [Transfers/Payouts](https://developers.monnify.com/docs/disbursements), [API reference](https://developers.monnify.com/api)

Provider setup checklist:

- Confirm the business account, contract code, settlement wallet funding model, approved transfer products and fees with Monnify.
- Obtain written confirmation of disbursement enablement, regulatory/compliance requirements, static egress IP allowlisting and any indemnity or operating terms.
- Confirm whether MFA/OTP approval is required for KiaKia's account and who may authorize it.
- Use Monnify's bank list and Name Enquiry result as the source for bank code and account name. Monnify documents also make `destinationAccountName` mandatory for the disbursement request. [Disbursement change notice](https://developers.monnify.com/blog/changes-to-monnify-disbursement)
- Configure the production webhook URLs for disbursement outcomes. Verify the production `monnify-signature` against the raw body with the client secret, deduplicate provider events, and handle successful, failed and reversed transfers. Monnify notes that the signature header is absent from sandbox notifications, so sandbox testing must not be mistaken for production signature verification. [Webhooks](https://developers.monnify.com/docs/webhooks), [Going Live](https://developers.monnify.com/docs/live)
- Confirm the exact callback signature algorithm against Monnify's current integration guidance and a provider test vector before implementation. The general webhook page describes an HMAC-SHA512 header check but later gives a SHA-512(secret + payload) formula; the separate disbursement transaction-validation callback uses `X-Monnify-Signature` with HMAC-SHA256 and a timestamp. Treat these as distinct contracts, and do not reuse the collections webhook verifier without that review. [Webhooks](https://developers.monnify.com/docs/webhooks), [Transaction validation](https://developers.monnify.com/docs/disbursements/transaction-validation)
- Continue to verify provider state server-side and match amount and reference before changing financial records; never authorize a transfer from a mobile/web redirect alone. [Verify Transactions](https://developers.monnify.com/docs/collections/manage-payments/verify-transactions)

## Beneficiary verification procedure for approval

This is a proposed operating procedure; the authorized business administrator must approve it before real payouts are built:

1. Bind each beneficiary to an authenticated vendor owner or rider account and confirm the relevant business/person identity using KiaKia's approved KYC records.
2. Collect only the destination bank and account number needed for payout. Call Monnify Name Enquiry on the server, compare the returned account name against the approved beneficiary name, and store the provider, bank code, masked account details, verification timestamp and result. Keep raw provider responses in restricted audit storage only if retention is approved.
3. Require a fresh Name Enquiry when the bank or account number changes and again before the first real transfer. Require a second authorized reviewer for account changes and for releasing any exception.
4. Keep unverified, mismatched, dormant or changed accounts in an exception state. Do not send funds or expose full account details in app notifications, logs or general admin views.

The administrator must approve identity evidence, name-matching rules (including business/trading names), re-verification timing, data retention, account-change cooling periods and exception approvers.

## Settlement policies needing business decisions

- Daily schedule time and effective date for each beneficiary type; cut-off rules for earnings released near the schedule.
- Minimum payout, maximum single/batch size, frequency limits, fees and who bears each fee.
- Treatment of refunds, chargebacks, reversals, disputes, negative balances, reserves and previously allocated earnings.
- Whether vendors and riders share a funding pool or have distinct funding/approval limits; who funds the Monnify wallet and how low balance pauses payouts.
- Whether an exception blocks only that beneficiary or the whole run, and who reviews/retries it.
- Required approval separation for schedule changes, beneficiary changes, batch approval and reconciliation sign-off.
- Customer/vendor/rider communications and the service level for pending, failed or reversed transfers.

## Security controls required before live transfers

- Keep provider keys in server-side secret storage; never ship them in either mobile app or browser bundle. Use separate sandbox and production credentials, least privilege and documented rotation.
- Enforce a server-side production kill switch and explicit environment allowlist. The scheduled simulation worker must remain incapable of calling a transfer endpoint.
- Restrict transfer initiation to an authorized service role and audited finance actions. Require idempotent, unpredictable provider references and database uniqueness before sending.
- Use static egress IP allowlisting, HTTPS, webhook signature verification on raw bytes, duplicate-event protection, retry limits and alerting for unknown/inconsistent callbacks.
- Recheck beneficiary verification, amount, currency, available funding and policy limits immediately before initiation. Do not debit a KiaKia payout ledger on a submitted/processing response.
- Keep immutable run, approval, provider-request/response, webhook and reconciliation records with access controls and retention approved by the business.

## Reconciliation requirements

For each future real batch, reconcile the internal approved batch against Monnify's transfer reference, unique per-transfer reference, destination bank/account mask, amount, fees, currency and final provider status. Match both webhooks and server-side status queries; retain pending items until a final state is confirmed. Investigate duplicates, unknown references, amount/name mismatches, reversals, provider timeouts and missing webhooks. A payout ledger debit should be posted exactly once only after the provider confirms the final successful state; failed or reversed items need an auditable compensating entry and owner review. Finance must sign off the batch total, fees, exceptions and funding-wallet movement against Monnify statements.

## Outstanding technical blockers

- No Monnify disbursement adapter, beneficiary Name Enquiry service, transfer authorization flow or disbursement webhook is implemented.
- No production provider access, static IP approval, production credentials or approved operating limits have been supplied.
- The database migrations and 35-assertion suites are authored but were not applied/executed in this environment because the local database runtime is unavailable. Database integration sign-off is still required.
- The current admin reconciliation view checks simulation records and ledger allocation consistency; it is not a provider statement reconciliation.

Real-money functionality must stay disabled until provider access, business policy, beneficiary procedure, finance approvals, isolated database tests and provider reconciliation are all signed off.
