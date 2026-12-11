# Modular Rebuild Execution Log

## 2026-12-11

### Completed
- Created the isolated `rebuild/modular-foundation` branch from the production line.
- Added the architecture, compatibility, safety and cutover plan in `docs/MODULAR-REBUILD.md`.
- Extracted environment parsing from the monolithic startup module into the pure `src/config/environment.js` module.
- Updated `src/main.js` to consume the configuration helpers instead of owning the parsing implementation.
- Added focused unit tests in `test/config-environment.test.js`.
- Added the new config module to the syntax-check script.

- Routed the health server port through the same validated configuration module and added boundary tests.
- Moved runtime configuration composition out of `main.js`, preserving legacy credential fallback, explicit environment overrides and mutable country selection.
- Extracted the operations health HTTP adapter into `src/app/health-server.js` with live/readiness/authentication tests.
- Extracted Telegram HTTP transport, error normalization and 429 backoff into `src/telegram/client.js` with focused transport tests.
- Extracted recurring job registration into `src/app/background-services.js`, preserving Telegram and legacy polling modes, WhatsApp-offline guards and per-service health reporting.
- Extracted Telegram profile publication and readback verification into `src/telegram/profile.js`.
- Extracted per-chat Telegram dashboard refresh debounce and shutdown cleanup into `src/telegram/dashboard-refresh.js`, preserving the 30-second quiet period.
- Extracted Jumia global-stock lookup and stock-watch transition decisions into `src/catalog/stock.js`; all existing stock update flows continue using the same lookup contract.
- Moved approved-host product image selection and order price formatting into `src/catalog/presentation.js`; the image host allowlist and existing currency fallback behavior are preserved.
- Extracted the WhatsApp order alert application service into `src/notifications/whatsapp-order-alert.js`, retaining legacy-shop duplicate suppression, shop-name lookup, image fallback, detailed item captions and offline/disabled guards.
- Moved network error-code normalization into `src/shared/errors.js` so startup and other adapters can share a stable error contract.
- Extracted Telegram private-chat validation, navigation-back handling, vendor-progress observation and navigation context setup into `src/telegram/update-context.js`; the main module now delegates inbound context preparation to this adapter.
- Added focused tests for dashboard debounce/cancellation, stock lookup/threshold transitions and network error normalization.
- Extracted the AES-256-GCM persistence codec into `src/persistence/data-crypto.js`; the SQLite store now delegates value encryption/decryption to this module without changing the database schema or ciphertext format.
- Extracted encrypted key/value SQL operations into `src/persistence/kv-repository.js`; `Store` delegates its `get`, `set` and `remove` operations to the repository while retaining its existing API, SQLite table and encryption codec.
- Added repository contract tests for encrypted round trips, deletion and dependency validation.
- Added codec tests for UTF-8 round trips, tamper detection, wrong keys and truncated ciphertext, and included the module in syntax checks.
- Extracted order-status normalization, status labels and shipment-history presentation into `src/orders/status.js`; the existing shipment observer re-exports the helpers to preserve its current public interface.
- Extracted shipment event classification into pure `src/orders/shipment-events.js`. The shipment observer now delegates ready-to-ship, status-transition and cancellation event decisions to that module while retaining queueing, history persistence and legacy replay handling at the application boundary.
- Added focused tests for first-ready alerts, repeated-ready suppression, shipped transitions and cancellation replay semantics.
- Added syntax checks for the shipment observer and its extracted domain modules. During review, removed the duplicate shipment-details implementation left in the observer after extraction.
- Added focused tests for cancellation normalization, status labels, tracking-number deduplication and shipment-history output.
- Extracted issued-credit arithmetic into pure `src/billing/ledger.js`; `Billing.issued()` now reads/decrypts persisted rows and delegates the reconciliation calculation to the domain module. This preserves the existing ledger semantics while making standard and gifted-credit accounting independently testable.
- Added ledger tests for charged/reserved/released credits, separate gifted-credit holds and counter mismatches.
- Investigated the long-running CI test step: the health-server test left Node fetch keep-alive connections open, preventing the test runner from exiting. Updated teardown to close all server connections before awaiting server shutdown.

### Additional extraction and integration fixes
- Extracted manual stock-watch registration and low-stock transition delivery into `src/catalog/stock-watches.js`; removed the 20-SKU cap. Separated automatic full-catalogue scanning into `src/catalog/stock-catalog-scanner.js`, with resumable per-shop pagination, persisted page/variation cursors and round-robin shop scheduling. A dedicated worker checks up to 20 variations per batch, with a three-second pause between batches. The Jumia API client's per-shop rate limiter controls request pacing; actual daily throughput depends on catalogue size and API response times. Automatic catalogue alerts use a default low-stock threshold of 5 units; manual watches retain their individually selected thresholds.
- Added stock-watch tests for unlimited registration, validation, disabling, scan throttling, low-stock transitions and per-watch failure isolation. Added catalogue scan tests for persisted cursor resume, pagination completion, 24-hour rescan eligibility, failed/unavailable stock retries and one alert per low-stock transition.
- Extracted fulfillment item filtering, cross-item shipment-provider intersection and pending-unpacked selection into `src/orders/fulfillment-selection.js`, with tests for shop scoping and provider consistency.
- Updated the composition root to inject the Jumia API into all global-stock reads. The previous extracted helper required the API adapter but several call sites omitted it, which caused stock reads to fail and be silently deferred; all affected call sites now pass the correct shop-scoped or platform API.

- Extracted Telegram feed activity persistence and feed-ID validation into `src/telegram/feed-activity.js`, with tests for history ordering, 50-entry retention, feed UUID validation and stock-update context.
- Extracted Telegram shipping-label PDF validation, document delivery, audit recording and seller follow-up into `src/telegram/shipping-label.js`; added tests for valid delivery, malformed/oversized payloads and transport failure ordering.
- Removed the shipping-label transport implementation from `src/main.js`; the composition root now supplies Telegram and seller-tools dependencies explicitly.
- Added syntax checks for the stock-watch service, catalogue scanner, feed-activity adapter and tests, catalogue scanner tests, fulfillment-selection and shipping-label modules.

### Verification status
- Repository changes are committed to the rebuild branch.
- A GitHub Actions run has not yet been returned for the current branch head. Do not treat this milestone as CI-verified or production-ready.
- Production `main`, the Nevox updater, the live database and the WhatsApp session have not been changed by this rebuild work.

### Next extraction sequence
1. Map startup composition and split dependency wiring from process lifecycle.
2. Define repository contracts and isolate SQLite access.
3. Extract order lifecycle and billing invariants into pure domain modules.
4. Move Jumia side effects behind application use cases and durable operation records.
5. Rebuild workers and Telegram/WhatsApp interfaces over those use cases.


## Seller alert configuration extraction

- Extracted WhatsApp seller-alert destination setup, verification-code issuance, verification, rate limiting, disable flow, and account-to-shop propagation into `src/notifications/seller-alert-configuration.js`.
- `src/main.js` now constructs the service with injected store, WhatsApp sender, Telegram reply, vendor progress, owner, and membership lookup dependencies.
- Added focused tests for phone validation, verification, account-level propagation, disabling, and vendor-progress reporting in `test/seller-alert-configuration.test.js`.
- Added syntax checks for the new service and test file.
- Existing alert scan and delivery loops remain in place; this extraction changes ownership of configuration logic only.
- CI has not yet reported a run for the latest branch head. No production merge, deployment, database migration, or WhatsApp session change.


## Order alert status reporting extraction

- Moved the order-alert status report into `src/notifications/order-alert-status.js`.
- Injected shop lookup, release identifier, WhatsApp connectivity, owner destination, legacy-alert state, store, and Telegram reply dependencies.
- Kept the existing report fields: latest and successful scan times, rows checked, queued counts, scan failures, WhatsApp destination and queue counts, and Telegram backlog.
- Added tests for populated reports, offline/no-shop states, and owner isolation.
- Alert scanning and notification delivery remain in their existing services; this extraction is limited to status reporting.
- CI is still pending for this branch. No production merge, deployment, database migration, or WhatsApp session change.


## Seller order scan query planning extraction

- Moved incremental and recovery query construction into `src/orders/order-scan-queries.js`.
- Preserved the three regular queries, seven-day creation reconciliation, five-minute reconciliation cadence, 89-day recovery window, and one-time all-status upgrade reconciliation.
- Added focused tests for new shops, upgrade recovery, normal incremental scans, and due reconciliation.
- The scan executor, item validation, alert deduplication, and notification queues remain unchanged.
- Latest branch verification is still queued; no production merge or live service changes.


## Telegram order browser extraction

- Extracted pending/ready order list retrieval, seven-day query window, pagination, exact order-number search, order detail rendering, image delivery, and fulfillment action selection into `src/orders/order-browser.js`.
- Injected the API, date formatter, ID validation, button builder, Telegram reply, image sender, price formatter, pending-item selector, and fulfillment session store.
- Added tests for date filtering, pagination, exact search, order detail content, eligible fulfillment buttons, and invalid IDs.
- Fulfillment execution and package submission remain in the separate fulfillment handler and were not changed in this extraction.
- Verification remains pending until GitHub Actions completes.


## Fulfillment selection and resume UI extraction

- Extracted recent fulfillment-order recovery and package item-selection prompt rendering into `src/orders/fulfillment-ui.js`.
- Injected store access, order ID validation, pending-order fallback, Telegram reply, and button construction.
- Preserved legacy saved-order compatibility, duplicate removal, invalid-ID filtering, selected-item markers, provider selection action, and cancel action.
- Moved recent fulfillment-order history persistence into the same module, retaining the 50-order cap and newest-first deduplication.
- Added focused tests for saved-order recovery, pending-order fallback, selected package rendering, empty selections, and history persistence.
- Fulfillment API calls, packing, Ready to Ship transitions, tracking validation, and label generation remain in the orchestration handler and were not changed.
- Added syntax checks for the new module and test.
- CI verification is pending. No production merge, deployment, database migration, or WhatsApp session change.


## Fulfillment execution handler extraction

- Moved Telegram fulfillment orchestration into `src/orders/fulfillment-handler.js`.
- Preserved package item selection, shared drop-off-provider selection, preferred centre ordering, tracking-code validation, packing confirmation, Ready to Ship confirmation, and label generation.
- Kept the pre-submit Jumia item refresh checks, post-timeout status recheck, order activity recording, and per-chat session expiry checks.
- Wired the extracted handler into `src/main.js` through injected dependencies so the existing Telegram routes continue to call the same handler interface.
- Added focused tests for invalid order IDs, eligible item selection, no-eligible-item refresh, and expired session rejection.
- Added syntax checks for the new module and tests.
- CI verification is pending. No production merge, deployment, database migration, or WhatsApp session change.


## WhatsApp seller notification delivery extraction

- Moved queued WhatsApp seller-alert delivery into `src/notifications/seller-notification-delivery.js`.
- Preserved online-state and concurrent-run guards, shop ownership and membership checks, destination revalidation, per-order update deduplication, billing reservations, send failure handling, and auto-fulfillment alert acknowledgement.
- Preserved the single-photo delivery behaviour for order alerts.
- Added focused tests for text delivery, first-photo delivery, destination changes, send failures, and offline WhatsApp.
- Wired the delivery service into `src/main.js` with injected store, WhatsApp, billing, and operations dependencies.
- Added syntax checks for the service and test.
- CI verification is pending. No production merge, deployment, database migration, or WhatsApp session change.

## Telegram reply delivery extraction

- Added `src/telegram/reply-delivery.js` and moved the durable Telegram reply queue drain out of `src/main.js`.
- The service retains tenant-worker scheduling, menu access-snapshot checks, recipient authorization, billing reservations, edit-to-send fallback, menu message ID replacement tracking, durable completion/failure handling, and 30-second dashboard refresh scheduling.
- Main runtime now supplies dependencies through a factory; SellerTools is resolved lazily so module wiring does not access it before its initialization.
- Added focused tests for empty queues, successful durable delivery and billing settlement, and stale menu authorization.
- Production database and WhatsApp session are untouched. CI must pass before merge.

## Seller order discovery extraction

- Moved connected-shop order discovery into `src/notifications/seller-order-discovery.js`.
- Preserved account-to-shop alert destination synchronization, all-connected-shop discovery (including shops without WhatsApp alerts), round-robin scanning of up to 20 shops per pass, and per-shop tenant worker scheduling.
- Preserved incremental and recovery query planning, 89-day recovery-gap warning, order/shop ownership validation, item readiness checks, auto-fulfillment observation, shipment-event deduplication, Telegram chunking, WhatsApp notification deduplication, diagnostic counters, cursor advancement only after successful scans, and notification delivery after the scan.
- Wired the service into the composition root using explicit dependencies. No order query, message format, billing reservation, or database schema was intentionally changed.
- Added focused tests for the empty-shop scan path, health reporting, notification drain, and dependency validation.
- Added the new service and test to the syntax-check script.
- GitHub Actions was queued for the current commit at the time of this update. This extraction is not yet CI-verified. Production `main`, the live database, and the WhatsApp session remain untouched.

## Telegram stock update workflow extraction

- Moved the interactive stock update conversation into `src/catalog/stock-update-flow.js`.
- The extracted service owns its session state, stock buttons, search, QC-approved variant selection, global-stock readback, quantity validation, staged confirmation, stale-stock recheck, command confirmation, feed activity recording, and cancellation/back navigation.
- Kept the existing stock watch and automatic catalogue scanner services separate. The Telegram router now asks the stock-flow service whether a session is active and clears it when the user returns to the dashboard.
- Added focused tests for session creation, stale callback rejection, cancellation, and dependency validation.
- Added module and test syntax checks. GitHub Actions is still queued for the latest branch head, so this extraction is not yet CI-verified. Production `main`, the live database, and the WhatsApp session remain untouched.

## Seller dashboard extraction

- Moved the seller-facing shop dashboard and order workflow into `src/orders/seller-dashboard.js`.
- Preserved shop membership scoping, owner/staff roles, owner-only controls, alert configuration, staff assignment, stock staging and confirmation, stock status readback, order item verification, shipment history, fulfillment actions, 89-day order history, filters, pagination, and shop-specific audit recording.
- Kept the dashboard's existing in-memory expiring button selections and stock drafts injected from the composition root; no database schema or persisted key format was changed.
- Added tests for the empty-shop state and rejection of an unavailable shop.
- Added module and test syntax checks. CI remains pending for the latest branch head; this extraction is not yet verified by the full suite. Production `main`, the live database, and the WhatsApp session remain untouched.

## Notification outbox delivery extraction

- Moved Telegram feed notices, WhatsApp order-photo queue handling, legacy notice cleanup, and durable WhatsApp order-notice delivery into `src/notifications/outbox-delivery.js`.
- Preserved feed readback and activity recording, Telegram delivery/acknowledgement ordering, legacy photo suppression when Telegram is enabled, shop/destination ownership checks, photo retry limits, WhatsApp retry backoff, and durable outbox acknowledgement only after successful delivery.
- Moved creation of the existing `whatsapp_order_retry` table into the outbox service initialization. The schema and existing rows are unchanged.
- Added an empty-queue integration test and syntax checks for the service and test.
- CI remains queued for the latest branch head; full-suite verification is still outstanding. Production `main`, the live database, and the WhatsApp session remain untouched.

## Telegram polling and worker lifecycle extraction

- Moved Telegram long polling, webhook conflict recovery, bot authentication checks, durable inbox recovery, intake throttling, callback acknowledgement, dedicated message/callback worker scheduling, retry backoff, and worker draining into `src/telegram/polling.js`.
- Preserved the separate message and callback pools and their shared tenant locks. Interrupted in-flight writes remain marked for review rather than blindly replayed.
- Moved the worker's running/done/review state transitions and recovery response with the polling service.
- Added focused tests for successful job completion and failed-job review/recovery handling, plus syntax checks.
- The Telegram message/callback command router remains the next extraction target. CI remains pending; production `main`, the live database, and the WhatsApp session are untouched.

## Telegram command and callback router extraction

- Moved Telegram private-chat command and callback routing into `src/telegram/update-router.js`.
- Preserved vendor administration authorization, panel pagination, alert-status reporting, seller-tools dispatch, bulk fulfillment, shop ID lookup, WhatsApp alert setup, credential deletion and onboarding, seller shop/staff role checks, stock watches, fulfillment routing, order browsing, stock updates, feed status, and command execution.
- Kept the router behind a small composition-root wrapper. It is initialized after its application services are constructed, while the durable polling worker continues to invoke the same processing entry point.
- Added focused tests for private-chat enforcement and callback acknowledgement when intake is rate limited, plus syntax checks.
- CI remains pending. The router extraction has not yet been verified by the full test suite. Production `main`, the live database, and the WhatsApp session remain untouched.

## Additional Telegram and runtime service extractions

- Extracted the order-photo sender into `src/telegram/order-images.js`, retaining approved photo URL filtering, deduplication, the five-image cap, and best-effort delivery.
- Extracted accepted Jumia write-feed recovery into `src/orders/write-feed-recovery.js`, preserving shop ownership checks, recovered feed metadata, transaction boundaries, and accepted-to-tracked state changes.
- Extracted watchdog/storage-health ingestion and owner incident reporting into `src/app/reliability-check.js`; made its clock injectable for deterministic tests.
- Extracted verified scheduled backups into `src/app/scheduled-backup.js`, preserving the recent verified remote-backup skip, local restore drill, encrypted recovery bundle, Telegram off-host copy, upload fallback, retry backoff, and in-flight backup reuse. Shutdown now waits on the service-owned in-flight task.
- Added focused tests and syntax checks for each service.
- Full CI is still pending on the rebuild branch. No production merge, deployment, database migration, or WhatsApp session change.

## Graceful shutdown extraction

- Moved shutdown sequencing into `src/app/shutdown.js`.
- Preserved idempotent shutdown, closing-state propagation, Telegram abort, dashboard refresh cancellation, heartbeat/timer cleanup, WhatsApp stop and serial drain, health-server close, Telegram worker completion, supervisor drain, in-flight backup completion, database lease release, database close, and process exit.
- Kept process-level state in the composition root and injected getters/setters so health reporting and dashboard refresh observe the same stopped state.
- Added tests for idempotency, cleanup ordering, and dependency validation.
- Full CI remains pending; no production merge, deployment, database migration, or WhatsApp session change.

## Composition-root initialization-order review

- Reviewed the new service construction order after the dashboard, stock-flow, fulfillment, and Telegram extractions.
- Moved Telegram order-image delivery ahead of order-browser construction, restored fulfillment UI initialization before reading its methods, and introduced lazy proxies for SellerTools and Commands where services must be composed before those application objects are fully initialized.
- This keeps the original circular application relationships intact without eagerly reading uninitialized bindings. The fix is source-reviewed but still requires the queued CI run and runtime startup verification.

## Scoped Jumia seller API client extraction and restoration

- Restored the connected-shop API factory to the rebuild composition root and moved it into `src/jumia/seller-shop-client.js`.
- Preserved owner/staff authorization before every request, write restrictions for viewer/packing roles, legacy owner credential reuse, shop-specific OAuth isolation, audit/write account scoping, per-credential request rate limiting, and serialized token refresh.
- Added tests for revoked ownership, legacy token delegation, and missing connected-shop credentials.
- This review also caught that the seller API factory had been absent from the rebuild composition root. It is now explicitly wired before stock scanning and seller services are constructed.
- CI and runtime startup verification remain outstanding. Production `main`, the live database, and the WhatsApp session remain untouched.

## Follow-up composition and legacy outbox regression review

- The dependency-order review found that seller alert configuration was receiving the WhatsApp client before the client was initialized. Routed that dependency through a lazy proxy so the service can be composed early and access the real client only when an alert operation runs.
- The same review found a legacy WhatsApp photo fallback still referring to the composition-root variable `c` after extraction. Replaced it with the already injected `ownerPhone` dependency.
- Added a focused regression test confirming the legacy photo queue uses the injected owner phone and drains the queued item after successful delivery.
- These changes are on the rebuild branch. GitHub Actions for the latest head are queued, not passed. The PR remains open and production `main`, the live database, and the WhatsApp session remain untouched.

## Syntax-check coverage audit

- Compared every newly added JavaScript module and test against the `npm run check` script.
- All 42 new source modules were already included. Added the 19 missing test-file syntax checks so every one of the 42 new tests is covered by the explicit syntax-check stage as well as the full `node --test` suite.
- The latest branch head must still pass GitHub Actions before merge; queued checks are not treated as passing.


## 2026-12-11 integration review follow-up
- Fixed seller notification delivery to use the lazy WhatsApp service proxy, preventing access to the WhatsApp binding before initialization.
- Replaced the seller-tools, commands, and WhatsApp lazy proxies with a shared method-binding proxy so service methods retain their owning instance as `this`.
- Verified every relative import in `src/main.js` resolves to a tracked file on the rebuild branch.
- GitHub Actions for the latest head are still queued; no test pass is claimed and the draft PR remains unmerged.


## 2026-12-11 verified integration milestone

- GitHub Actions run `48810200648` completed successfully for commit `692ea87a3a196b7907b0203a3677d248b1e745fe`.
- The complete test suite passed: 472 tests, 0 failures, 0 skipped.
- `npm run check` passed.
- `npm audit --omit=dev --audit-level=high` reported 0 vulnerabilities.
- The draft pull request remains open and unmerged. Production `main`, the production database, and the WhatsApp session remain untouched.
- Passing CI verifies the current automated suite, not production parity or deployment readiness.
- Next work: compare every externally visible production workflow against the modular branch, then continue extracting remaining domain/application responsibilities without changing their contracts. Prioritize billing reconciliation and admin controls, vendor growth/campaigns, Jumia hub eligibility and fulfillment, and the full order lifecycle/notification path. Add integration tests for any uncovered production behavior before considering promotion.


## Persistence schema boundary extraction

- Moved SQLite table/index creation, schema-version validation, and the active-worker migration guard into `src/persistence/schema.js`.
- Kept the current schema version, table names, columns, indexes, WAL/synchronous settings, snapshot bypass, and downgrade/migration error messages unchanged.
- `Store` now delegates schema initialization to the persistence module; encrypted legacy outbox conversion remains in the Store transaction and is not changed by this extraction.
- Added isolated in-memory SQLite tests for version-one migration, preservation of existing records, newer-schema downgrade refusal, active-worker protection, snapshot migration, and invalid dependencies.
- Added the new source and test to the explicit syntax-check script.
- Verification is pending on the latest branch head. No production database has been opened or migrated by this change.
