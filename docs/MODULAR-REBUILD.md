# Modular System Rebuild

## Objective

Rebuild the Jumia vendor bot around explicit modules and stable contracts. Preserve current behavior and production data while removing cross-module coupling. This is a staged refactor, not a database reset or a one-shot rewrite.

## Non-negotiable preservation rules

- Keep the existing Nevox entrypoint contract: `start.js` pulls the selected branch's code and launches `start.mjs`.
- Keep the existing DATA_KEY, .env values, SQLite database, WhatsApp Baileys auth directory, vendor identities, shop memberships, billing ledger, order history and audit records.
- No destructive schema migration. Every schema change must be additive, versioned, backed up and tested against a copy of a real-shaped database.
- Keep Jumia writes behind authorization, idempotency/replay protection and a durable operation ledger.
- Keep admin-only actions isolated from vendor actions.
- Do not switch production to this branch until the full test suite, migration rehearsal and operator acceptance checks pass.

## Target architecture

```
src/
  app/
    bootstrap.js          # composition root, lifecycle, shutdown
    container.js          # dependency wiring, no business logic
    health.js             # readiness/liveness and release identity
  config/
    index.js              # validated immutable configuration
  domain/
    orders/               # order model, state transitions, invariants
    shipments/            # tracking states and label rules
    billing/              # credit accounting and reconciliation rules
    vendors/              # vendor/shop membership and permissions
    growth/               # attribution, campaigns and referrals
    catalog/              # product/stock domain rules
  application/
    orders/               # use cases: list, inspect, synchronize
    fulfillment/          # reserve, submit, reconcile, alert
    billing/              # charge, refund/release, audit, grant
    vendors/              # onboarding, connect, revoke, invite
    growth/               # campaign links, attribution, rewards
  infrastructure/
    persistence/
      sqlite/             # schema, repositories, transactions
    queues/               # durable jobs, retries, deduplication
    observability/        # structured logs, metrics, audit sinks
    backup/               # snapshot, encryption, restore
  integrations/
    jumia/                # auth, HTTP client, orders, hubs, feeds
    telegram/             # polling, callback transport, keyboards
    whatsapp/             # Baileys session, send queue, pairing
  interfaces/
    telegram/
      handlers/           # thin command/callback handlers
      screens/            # admin and seller panels
    whatsapp/
      handlers/
  workers/
    order-discovery.js
    fulfillment.js
    shipment-tracking.js
    notifications.js
    growth-followups.js
    maintenance.js
  shared/
    errors.js
    ids.js
    time.js
    validation.js
```

The exact file layout may be adjusted after the dependency audit. The boundaries and contracts are the important part.

## Module contracts

1. **Domain modules** are pure business rules. They do not import Telegram, WhatsApp, Jumia HTTP, SQLite or environment variables.
2. **Application use cases** orchestrate domain rules and repository/integration interfaces. They receive dependencies explicitly.
3. **Integrations** translate external APIs and events into internal contracts. They do not make billing or vendor-permission decisions.
4. **Repositories** own SQL and transactions. Business modules do not issue ad-hoc SQL.
5. **Interfaces** translate Telegram/WhatsApp input into use-case calls and render results. UI handlers do not perform direct Jumia writes.
6. **Workers** call application use cases. Every worker has bounded concurrency, per-vendor ordering where required, retry policy, deduplication key, timeout and graceful shutdown.
7. **Composition root** wires dependencies once. No module imports the global application instance.

## Core event and state contracts

- Order lifecycle: `PENDING -> READY_TO_SHIP -> SHIPPED -> DELIVERED`, with `FAILED` as a terminal failure outcome and explicit cancellation/return handling where Jumia reports it.
- A real status transition may create one notification event. Polling the same status or receiving a tracking-number-only update must not create duplicate transition alerts.
- Initial order alert, ready-to-ship alert and consolidated shipping-label delivery remain the three core notifications. Later genuine lifecycle transitions are separate status updates.
- Every Jumia mutation records intent before the request and reconciles its remote result. Unknown outcomes are reviewed, never blindly replayed.
- Billing credit balance is derived/reconciled from immutable invoice, grant and usage ledger entries, not guessed from UI counters.
- Vendor authorization is checked at the application boundary and again immediately before a queued external write.
- Telegram callbacks are acknowledged quickly, validated against actor + action + expiry, and dispatched to a bounded callback worker.
- WhatsApp session state remains owned by the integration adapter and is never reset by an application deployment.

## Rebuild phases

### Phase 0: inventory and safety baseline
- Map current modules, imports, exported APIs, database tables, environment variables, timers, handlers and external side effects.
- Run the existing full test/check/audit workflow and record the baseline.
- Add contract tests around current externally visible behavior.
- Create fixtures representing existing SQLite schema and encrypted records.
- Identify duplicate/legacy paths and decide which are active before moving code.

### Phase 1: application composition and adapters
- Split startup from composition. `start.mjs` remains a stable bootstrap; a new composition root wires services.
- Define interfaces for Jumia, Telegram, WhatsApp, clock, repositories, queue and notifications.
- Wrap existing integrations without changing behavior.
- Add startup/shutdown lifecycle tests and adapter contract tests.

### Phase 2: persistence and domain boundaries
- Centralize SQL behind repositories and transactions.
- Extract pure order lifecycle, billing accounting, vendor authorization and growth attribution rules.
- Preserve existing table names/columns initially. Add schema migrations only where necessary.
- Add invariant tests and migration tests from a copy of the existing database.

### Phase 3: application use cases and workers
- Move order discovery, fulfilment, shipment tracking, billing, vendor onboarding and growth follow-ups into independent use cases.
- Workers call use cases rather than UI handlers calling integrations directly.
- Give each queue explicit concurrency, ordering, retry, dead-letter/review and deduplication behavior.
- Keep one process and SQLite as the first target. Do not introduce distributed infrastructure without a measured need.

### Phase 4: Telegram and WhatsApp interfaces
- Rebuild admin and vendor menus as thin screens over use cases.
- Centralize callback routing and authorization.
- Preserve the existing three-message order-alert policy and status transition updates.
- Keep Telegram dashboard refresh behavior and WhatsApp pairing/session compatibility.

### Phase 5: cutover and hardening
- Run the old and new application logic against fixtures and a staging copy, not two live writers against Jumia.
- Rehearse backup, migration, restart, rollback and uncertain-write recovery.
- Run complete tests, syntax checks, dependency audit, simulated load and a production acceptance checklist.
- Promote only after owner approval and verified backup. Keep the old release and pre-migration snapshot available.

## Definition of done

- All business modules have explicit inputs/outputs and no hidden global state.
- No Telegram handler or worker contains raw SQL or direct Jumia mutation logic.
- Every Jumia write is permission-checked, ledgered and recoverable.
- Existing vendor, billing, shop, WhatsApp and order data survives a migration rehearsal.
- Existing critical workflows have integration tests: onboarding, multiple shops, order discovery, pending-to-delivered/failed lifecycle, hub selection, fulfilment, labels, three core notifications, billing reconciliation, campaigns/referrals and admin isolation.
- CI passes; no known high/critical dependency vulnerabilities; startup and graceful shutdown are tested.
- Live deployment is not declared complete until Nevox restart and real Telegram/WhatsApp/Jumia smoke tests are confirmed.

## Operational deployment constraint

The current root `start.js` updater and `start.mjs` startup flow are part of the deployment contract. A modular rebuild must not assume that changing application files also replaces the root updater. Any updater change needs a separate, explicit operator step and a tested recovery path.
