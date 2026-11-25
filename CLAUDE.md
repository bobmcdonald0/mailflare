# CLAUDE.md

Next.js App Router on CF Workers via vinext (`vp`). Drizzle over D1, or PostgreSQL/MySQL/libSQL via `DATABASE_URL`. `worker.ts` = entrypoint (fetch, email, queue, scheduled). `AGENTS.md` points here.

## Commands

```bash
npm run dev                    # db:bundle + vp dev :3000
npm run lint                   # oxlint
npx tsc --noEmit               # ONLY type check: build ignores TS errors, noImplicitAny off. Needs db:bundle once
node --test tests/*.test.mjs   # pass the glob (Node 24 reads bare tests/ as a module)
npm run db:bundle              # regen src/lib/migrations/bundle*.json
npm run db:generate[:pg|:mysql]
npm run db:smoke -- <DATABASE_URL> [driver]   # MAILFLARE_DB_DIALECT must match
npm run cf-typegen             # cloudflare-env.d.ts: never hand-edit
npm run build:node | dev:node | start:node    # self-hosted Node (Docker)
```

Tests must not need Workers bindings; D1/R2 work goes in `scripts/` against `npm run dev`.

## Schema and migrations

Every schema change ships for **all three dialects** in one change:
- `drizzle/migrations/` (SQLite, ledger `d1_migrations`); `drizzle/migrations-pg/`, `drizzle/migrations-mysql/` (`0000_baseline`, hand-written `0001_triggers_and_seeds`, then numbered; ledger `mailflare_migrations`).
- `drizzle-kit generate` prompts on a SQLite snapshot conflict: recent SQLite migrations are hand-written in generated style.
- SQLite trigger behaviour on `messages`, `folders`, `mailboxes`, `mailbox_aliases` (JMAP change log, `trashed_at`, search) needs hand-written PG + MySQL equivalents.
- `npm run db:bundle`; commit `bundle-postgres.json` + `bundle-mysql.json` (`bundle.json` is gitignored). PG/MySQL split only on `--> statement-breakpoint`.
- `tests/database-dialects.test.mjs` fails on drift or stale bundle.

## Backups

New/renamed/removed table → same change updates `BACKUP_TABLES` + `INTERNAL_TABLES` (`src/lib/backups/export.ts`, FK order), `BACKUP_TABLE_GROUPS` (`table-groups.ts`, exactly one group each), `DatabaseBackupTable` (`types.d.ts`). Exclude only derived/internal tables, with a reason. Old backups must stay restorable.

## Database rules

- Always read `env.DB` (`withDatabase` swaps in the external DB). Tables typed as SQLite: use only query-builder calls all three dialects share. Timestamps = seconds in `bigint`.
- Raw SQL: helpers in `src/db/sql.ts` + `src/db/introspect.ts`. No bare `0`/`1` booleans, no `x = 0` on booleans, no `||` concat, quote `key`/`read`/`repeat`/`change`, no raw `ON CONFLICT ... SET col = col + 1`.
- Driver errors: `src/lib/database-errors.ts` (message is on `cause`; `String(error)` misses it).
- MySQL claims rely on mysql2's default `FOUND_ROWS` flag: never disable it.
- Optional features degrade on old DBs: missing table/column → return nothing.
- `jmap_changes` is written only by triggers. Never from app code.

## Runtime rules

- Blobs only via `env.BUCKET` (R2 API); `withStorage` swaps B2/S3. New R2 method → add to `B2Bucket`. Never read `cloudflare:workers` env for storage.
- Bindings via `getEnv()`/`getEnvAsync()` then `getDb(env)`; Node runtime builds the same env shape (`server/runtime/env.ts`). Divergences check `isNodeRuntime(env)`.
- `CF_EMAIL_WORKER_NAME`, Worker `name` and `WORKER_SELF_REFERENCE` in `wrangler.jsonc` must agree. `worker.ts` must keep exporting `RealtimeHub`.
- `email` handler never parses mail inline (R2 → `INBOUND_QUEUE`). Routing `forward`/`reject` run only in `worker.ts`.
- Domain routing (`src/lib/email/routing.ts`): `reject` rules, then exact mailbox/alias, then catch-alls. Keep the phase split. New rules must set `scope` (`domain` | `mailbox`).
- Address fields may be comma lists: use `splitEmailAddressList`, not `getEmailAddress`.
- Provider choice per domain records intent only; never touches DNS.
- Agent/MCP output is always a draft; every send needs human approval. IMAP passwords ride the queue message, never the DB.

## Auth

- `requireUser` throws (500); use `requireSessionUser` (401). API keys: `authenticateApiKey` + `requireScope`.
- Message queries scoped by accessible mailbox IDs (`src/lib/mailboxes/access.ts`), not `userId`. `getMailboxSettingsAccess` never grants message access.
- Password/MFA change → `deleteUserSessions` (also revokes device keys). System mail never lands in Sent.

## Gotchas

- Folders mostly virtual: `messages.status` drives views; `folderId` = user folders.
- Read-receipt pixel only in the provider copy, never stored Sent.
- Spam auth results trusted only from the receiving side. Keep regional brands out of `impersonation.ts`.
- JMAP `email-query.ts`: unsupported filter → throw `unsupportedFilter`, never drop silently.
- Self-update (`deploy-update.yml`) does not migrate. `checks.yml` runs only on the upstream repo; CI here is `[self-hosted, macOS, ARM64]`.
- Promotions: `messages.category` is `'promotions'` | `'primary'` | null; predicates mean promotions-or-not, never non-null. `detectBulkMail` is the one bulk detector.
- DMARC/TLS-RPT: `mailflare-reports@<domain>` is a reserved address, never a mailbox (`resolveIncomingMail` → `report`). Bounce suppression gated by `app_settings.suppression_mode`; DSNs count toward confirmation only when the receiving side saw DMARC pass.
- DAV: `dav_changes`/`dav_sync_state` written only by triggers. Inbound retries on missing column/table (migration pending) every 300 s.

## Conventions

Tabs. `@/*` → `src/*`. Non-trivial: sibling `*-types.d.ts` + `*-utils.ts`. API errors: `NextResponse.json({ error }, { status })`. Dialogs with many fields: `max-h-[calc(100vh-4rem)] overflow-y-auto`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
