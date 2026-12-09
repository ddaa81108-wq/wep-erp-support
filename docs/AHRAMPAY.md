# AhramPay integration and owner credential settings

Contract: supplied Merchant API v1.4 Arabic guide (2026-11-30).

## Configuration

The user supplied the production base URL: https://ahrampay.com/api/v1/merchant. The owner enters the API key under Vodafone transfers → ربط الأهرام. The URL cannot be changed from the browser. The key is encrypted with the existing server credential key (ABDO_SECURITY_KEY_FILE when configured), is never returned by the API, and is never stored in browser storage. Saving does not make any provider request and does not prove that the provider accepts the key. Existing open jobs prevent replacing it with a different merchant credential. Each organization is isolated.

The adapter remains unavailable without a saved credential. No automatic transfer is created by saving: an administrator must separately select and confirm each pending transfer. The server worker observes saved settings without restarting. Back up the encrypted database together with the existing protected credential encryption key; neither key belongs in Git.

For development only, the prior opt-in environment configuration remains supported: AHRAMPAY_ENABLED=true, AHRAMPAY_BASE_URL and AHRAMPAY_KEY_FILE. Avoid using this shared environment fallback for multi-organization production. Database settings take precedence. Do not switch provider accounts while invoices are unresolved.

No provider sandbox exists. Automated tests intercept the provider hostname and use only synthetic accounts, keys and in-memory data. No real transfer has been tested. Signed Webhook samples and idempotency retention/account scope still require provider confirmation.

## Workflow and finance

Admin explicitly selects a pending transfer and confirms recipient and EGP amount. Executing manual transfers cannot be dispatched. A durable job and immutable payload/key are committed before HTTP. Existing client cooldowns, price tiers and LYD quote remain unchanged. Dispatch range is 100–50,000 EGP, not an artificial limit on manual transfers.

Pending/accepted/processing have no customer financial effect. Completion validates invoice, original EGP amount and all sender parts before recording one debt using the existing customer transaction service and key `vf:<request-id>`. Provider cost/rate are evidence, not customer rates. Rejection records a reason without debt. No remote cancellation endpoint is documented, so manual cancellation/completion is blocked after dispatch.

The worker leases one job, follows only open invoices with adaptive intervals and backs off after errors. After a lost POST reply it uses the exact frozen payload/key; after an invoice is known it uses GET status only. Automatic POST replay stops after 15 minutes and requires investigation because the guide does not specify retention. Never create a new request/key to work around an unknown result. This provisional timeout must be checked against the provider's retention before activation.

Completed jobs are not polled indefinitely. Provider reversals after completion are not implemented as automatic ledger edits: the guide does not define their settlement rules. A contradictory terminal result raises a conflict and preserves the original posting. Such cases require explicit reconciliation and a separately authorized compensating entry.

## Recovery and remaining provider details

`review` jobs retain invoice/evidence and lock manual actions; they are not failures and must not be resent. When an invoice is known, an admin can use “التحقق من المزوّد” to resume GET status checks only. Without an invoice the operation remains locked pending provider reconciliation. No automatic deletion or second transfer is offered. An unavailable provider, invalid response or network failure never fabricates success.

Webhook activation is deferred until the provider supplies a complete signed sample, signature encoding, timestamp units and retry/replay policy. No unauthenticated callback endpoint exists. Polling works independently of the browser in the meantime. Also confirm request quotas, idempotency retention/account scope, refunds, and whether execution may be cancelled after success. No API for balance/rate editing or client WhatsApp delivery is enabled.

## Local validation

`node --test tests/ahrampay.test.ts`

`node tests/ahrampay-ui.ts` (requires built web assets)

The UI test uses a fresh in-memory database, separate admin/customer browser sessions and an intercepted provider transport. It exercises confirmation, cancellation before dispatch, live completion, split sender receipt and exactly one provider submission. Source modules are split into adapter/config/queue/worker/settlement, with additive migration 70.
