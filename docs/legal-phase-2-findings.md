# Phase 2: payment and operations findings

This is a documentation review, not a backend implementation or complete technical audit. The policy model describes the proposed arrangement, which requires provider review and activation. Do not treat the policies as evidence that this arrangement is live.

- The existing checkout and payment verification code references Monnify (`apps/web/src/lib/monnify.ts` and customer order page). Confirm the current production provider and plan a separately approved migration before representing Paystack as active.
- Existing delivery verification and ledger flows reference `verify_delivery_and_release_escrow`; the full-cycle test documents vendor and rider release on delivery confirmation (`apps/web/e2e/cycle/full-cycle.spec.ts`). This conflicts with the intended vendor settlement independent of delivery confirmation and separate rider compensation. Audit database functions and all callers before changes.
- Existing refund operations include escrow and gateway/wallet paths (`apps/web/src/app/actions/admin-finance.ts` and `apps/web/src/lib/monnify-refund.ts`). Verify whether full customer-paid amounts, provider execution status, Kiakia funding, and justified documented vendor recovery are supported before relying on the proposed policy in operation.
- Existing settlement screens and tests describe simulated settlements; verify actual vendor payout capabilities and reconciliation, split configuration, provider approval, and rider payment processes.
- Reconcile customer, vendor and admin interface language with the implemented model when the technical migration is authorised; this task does not modify those flows.
- Confirm the data inventory, all processors and transfer destinations, cookie consent, retention, incident response and rights workflows against the privacy notice. Confirm registered office and official privacy contact; existing legal files and footer list different contacts. Obtain Nigerian legal review of all policies and operational practices before publication.

## Publication requirements and outstanding confirmations

- Confirm the registered office against company records and determine whether it must be included in the public policies. The address has been omitted from the pages until verified. Confirm that the published support email and telephone are monitored and appropriate for legal and privacy requests.
- Confirm the actual provider configuration, split settlement independent of delivery confirmation, and separate rider compensation before publishing terms that rely on the intended model. The current delivery-verification flow refers to escrow release.
- Confirm that the investigation process and full-refund policy, including fees, funding, execution tracking and documented vendor recovery, can be honoured operationally and under provider arrangements. Policy approval and payment execution are distinct; the current implementation requires separate assessment.
- Confirm delivery-code handling, rider assignment, tracking and customer complaint channels against the deployed service.
- Confirm Geoapify and Mapbox configuration and their data handling, launch-list retention and unsubscribe practices, the full processor inventory, international transfers, and legal bases. Source code indicates possible providers and workflows; deployment configuration and actual practices have not been independently verified.
