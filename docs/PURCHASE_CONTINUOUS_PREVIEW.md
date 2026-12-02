# Continuous purchases — operation and validation

Enable in an isolated local server with `loadConfig({ purchaseContinuous: true })`.
For the approved production rollout, set `ABDO_PURCHASE_CONTINUOUS=true` in the API
service environment and restart through the verified deployment workflow. It
defaults to false. A browser cannot enable this mode by submitting a request field.
The health endpoint exposes `purchaseRegisterMode` (`continuous` or `daily`) so
deployment verification can confirm the active mode without a financial write.
Back up both financial databases and the service configuration before rollout.

## Accounting invariants

- Existing merchant openings, entries, exchange rates and rounding are retained.
- Each merchant has one continuous displayed register. Existing day rows remain
  internal balance checkpoints so reconciliation, treasury, linked EGP accounts
  and old reports continue to use the same financial sources.
- New writes use the existing current storage bucket; dates changing never insert
  a carry entry or require finalization. Manual finalization returns 410 in this mode.
- Closing LYD = original opening + all nondeleted results − all payments.
  Vodafone EGP remains independent: original opening + Vodafone purchases − consumption.
- Loaded rows are a contiguous suffix anchored at the complete server closing
  balance. Loading older rows cannot change the closing balance or footer totals.
- The approved view displays one cumulative footer. Period summaries remain in
  the additive API contract, but no period selector or duplicate total cards are shown.
  Transaction date/time uses immutable creation time in Africa/Tripoli; the date
  column is display-only. No currency values are added together.
- Original opening balances are included once in the calculation and hidden in
  the footer. Remaining cumulative Vodafone EGP appears beneath its own column;
  the result, payment and remaining debt columns are independently labelled LYD.
- Type suggestions only edit the draft. Clicking a saved type opens its editor;
  no write occurs until save. Inputs, rows, headings and footer share eleven columns.
- The approved right navigation is shared across cockpit sections. The original
  and white/gold appearances retain their existing navigation.
- Version checks, CSRF, write permissions, idempotent replay and audit events
  remain active. Editing/deleting a legacy finalized entry additionally requires
  `purchases.finalize`; it does not unlock an entire historical day.
- Historical corrections propagate the delta to later internal checkpoints.
  No historical rates, dates or opening balances are migrated or rewritten.

## Validation

After `npm run build`, run `npm run test:purchases-continuous`. This exercises
legacy carry compatibility, 125 writes and replay, pagination, date/month boundaries,
historical changes, concurrent HTTP requests, permissions/CSRF and browser workflows
including two sessions and 24 theme/appearance/viewport combinations.
The release plan includes this check even when production remains in daily mode.

All tests create synthetic databases; they do not use production credentials or URLs.
On Windows, `ABDO_TEST_BROWSER_CHANNEL=chrome` selects the installed Chrome for
this browser test if the bundled headless Chromium cannot start.
