# BAGHERI Intelligence V2 — Shadow Core

Version: `2.1.0-shadow`

This directory contains the isolated V2 decision engine. It is loaded by the app shell but is **not wired to dashboard, Watch, Action, Risk, or persistence consumers**. Loading it has no effect on existing CRM behavior.

## Ownership

- `core.js`: one candidate policy, one canonical issue key, one priority calculation. The sales policy rules previously implemented in `alert_policy.js` are embedded here; financial-immediate signals bypass sales gates and seller suppressions.
- `seller-decision-store.js`: one normalized seller-decision vocabulary and idempotent event contract. This phase is memory-only; no IndexedDB/localStorage writes and no migration.
- `watch-lifecycle.js`: state transitions only. It does not detect, rank, filter, or decide seller feedback.

## Embedded sales policy

The core preserves the active v1.2 policy behavior: minimum account history for risk/Watch candidates; product-family purchase count; recent-purchase suppression; 3% basket-value share; 1.5× cycle check for LINE_DROP; real frequency/quantity change; STOP-CHECK and VALUE-CHECK advisories; documented exceptions for خشکبار یوکا / چیتی خمین and چلک مارکت / عدس روس; strongest issue per product family; account-volume consolidation; and pause/return handling.

Identity uses the current catalog `analysisGroupId` first. A stale signal `familyId` is only a fallback, not an override of the current catalog.

## Shadow verification

Run from the project root:

```bash
node tests/intelligence-v2/run.js
BAGHERI_BACKUP="/path/to/baqeri-backup.json" node tests/intelligence-v2/shadow-backup.js
```

The second command uses the legacy detector modules in an isolated Node VM, then sends their outputs through V2. The bridge is under `tests/`, not loaded by the app. It uses the harness's in-memory storage and does not change the supplied backup.

## Shadow refinements (2026-12-09)

- Early product-timing alerts with `daysSinceLast / medianCycleDays < 1` are retained, but marked `sellerActionLevel: observation` and downgraded to low severity. When independent frequency, quantity, or value-decline evidence exists, the advisory is `EARLY_TIMING_OBSERVATION_WITH_DECLINE`; otherwise it is `EARLY_TIMING_OBSERVATION`. This is an annotation/downgrade, not a deletion.
- Account-level `BASKET_SHRINK` keeps its original category and canonical key, and receives `basketShrinkAnalysis` based on equal 60-day windows and current `analysisGroupId` family identities. Classification values are `DIVERSITY_DECLINE`, `FAMILY_REPLACEMENT`, `CROSS_FAMILY_GROWTH`, or an explicit unclassified value. This classifier is evidence-labelled and experimental; its counts must be validated against the raw 2026-12-06 backup before treating the 1/2/12 split as reproduced.
- `candidates-v2.js` supports an opt-in baseline experiment via `config.excludeFirstCustomerPurchaseDate: true`. It excludes all invoices on the customer's earliest purchase date and returns a `baseline` audit object. Default is `false`; production/default behavior is unchanged.
- The baseline experiment is intentionally separate from the 74-decision Bridge output. Do not merge its results into that output until the two pipelines share the same input/output contract.

## Cutover status

No cutover. No financial, FIFO, customer-balance, check, backup/restore, or live Watch data path has been changed. Scores are provisional and have not yet been calibrated against the legacy Priority/Action outputs. Seller-decision persistence and Feedback/ACK write consolidation are subsequent work.
