# CLAUDE.md

Guidance for Claude Code (and other agents; `AGENTS.md` points here) working in this repository.

> **Schema change? Ship a migration for all three dialects (SQLite, PostgreSQL, MySQL)** and update the backup table lists. See "Schema and migrations" and "Backups" below.

## Commands

```bash
npm run dev                    # db:bundle, then `vp dev --port 3000` (Vite + vinext in local workerd)
npm run lint                   # `vp lint .` — Oxlint, configured in lint.config.ts
npx tsc --noEmit               # type check (the build does not); needs db:bundle once in a fresh checkout
node --test tests/*.test.mjs   # all tests; one file: node --test tests/follow-ups.test.mjs
npm run build                  # db:bundle, then `vp build` (vinext, including the complete Worker)
npm run preview                # build, then `vp preview` the Worker locally
npm run deploy                 # build + wrangler deploy; apply migrations afterwards from Admin settings

npm run db:bundle              # regenerate src/lib/migrations/bundle*.json from drizzle/
npm run db:generate            # drizzle-kit generate (SQLite) from src/db/schema/index.ts
npm run db:generate:pg         # same schema -> drizzle/migrations-pg
npm run db:generate:mysql      # same schema -> drizzle/migrations-mysql
npm run db:smoke -- <DATABASE_URL> [driver]   # migrations + query shapes on a real database (MAILFLARE_DB_DIALECT must match)
npm run db:migrate:local       # wrangler d1 migrations apply DB --local (--remote needs a concrete database_id)
npm run db:seed                # POST /api/seed against localhost:3000
npm run cf-typegen             # regenerate cloudflare-env.d.ts from wrangler.jsonc (never hand-edit it)

npm run build:node / dev:node / start:node   # self-hosted Node runtime (Docker)
```

- Tests are `node:test` files; pass the glob (on Node 24 a bare `tests/` is read as a module path). They must not need Workers bindings: anything that reaches D1 or R2 belongs in a script under `scripts/` run against `npm run dev`.
- `next.config.ts` sets `typescript.ignoreBuildErrors: true` and `tsconfig.json` sets `noImplicitAny: false`, so only `npx tsc --noEmit` catches type errors.
- `npm run deploy`: the Cloudflare Vite plugin writes `dist/server/wrangler.json` and redirects Wrangler to it, keeping the custom `worker.ts` entrypoint.

## Architecture

Next.js App Router running on Cloudflare Workers via vinext. Drizzle ORM over D1 by default (or PostgreSQL, MySQL, libSQL via `DATABASE_URL`), `env.BUCKET` (R2, B2 or S3) for raw MIME, attachments and backups, three Queues, a Durable Object for realtime, Workers AI for the assistant, and two crons (`0 2 * * *` daily, `*/5 * * * *`).

### worker.ts is the entrypoint

`worker.ts` wraps `vinext/server/fetch-handler` and adds what Next.js cannot express. Each handler receives the raw env and wraps it with `withDatabase(withStorage(env))`.

- **`fetch`** intercepts `/api/realtime` for the WebSocket upgrade (session cookie, then `env.REALTIME.getByName(user.id)`); everything else goes to vinext.
- **`email`** is the Email Routing handler. It resolves domain routing rules first (`resolveIncomingMail`, `src/lib/email/incoming.ts`) because `message.setReject()`/`forward()` only exist here, applies account-level forwarding (loop-guarded by `MAILFLARE_FORWARDED_HEADER`), writes raw MIME to R2 and enqueues to `INBOUND_QUEUE`. It never parses mail inline.
- **`queue`** is one consumer for all three queues (`mailflare-inbound`, `mailflare-outbound`, `mailflare-agent`). It dispatches on the body: inbound mail (`isInboundQueueMessage`), `agent.draft` (`processAgentDraftJob`), webhook retries (`isWebhookRetryMessage`), `import.run` (`isImportJobMessage`), `email.scheduled` (`processOutboundQueue`). Guards live in `worker-utils.ts`; failures `retry({ delaySeconds: 10 })` until `max_retries` (inbound 12); inbound mail failing on a missing column/table (migration pending) retries every 300 s (`settleFailedInboundMessage`), see `docs/deployment.md`.
- **`scheduled`** runs agent maintenance, trash retention, follow-up and calendar reminders and the import sweep on every cron; backups, account/Drive/JMAP retention and the orphaned raw-mail sweep only on the daily one.

`OUTBOUND_QUEUE` carries scheduled sends, webhook retries and import chunks (`env.d.ts` types it as that union); `AGENT_QUEUE` carries only `{ kind: "agent.draft", jobId }`. It also re-exports `RealtimeHub`, which must stay exported.

### Mail pipeline

- **Inbound:** `email` → R2 → queue → `processInboundMessage` (`src/lib/email/inbound.ts`) → `resolveInboundAddress` (deliver / reject / forward) → `parseRawMime` (postal-mime) → message + attachments → contacts → `dispatchWebhooks` → `notifyUsersOfNewMessage` over the Durable Object.
- **Outbound:** `src/lib/email/send.ts` / `sender.ts` compose with mimetext; `outbound_jobs` rows track queued sends. `to`/`cc`/`bcc` accept a string or array; `toAddr`/`ccAddr`/`bccAddr` store comma-joined lists, so use `splitEmailAddressList` (`src/lib/email/address.ts`), not `getEmailAddress`, when a value may be a list.
- **Composer:** `src/components/compose/rich-text-editor.tsx` is contentEditable; text/plain comes from `htmlToPlainText`. Quotes are wrapped by `wrapQuotedHtml` and folded by `splitQuotedHtml`. Forward copies attachments onto the draft (`copyMessageAttachments`); `/api/send` with `draftId` sends them.
- **Threading:** `resolveThreadId` (`src/lib/email/threading.ts`) matches `In-Reply-To`/`References` against `providerMessageId` in the same mailbox, else the Message-ID seeds a thread. Lists with `group=thread` return one row per thread plus `threadMessageIds`, which row and bulk actions expand to.

### Providers are per domain

`domains.sending_provider` and `domains.receiving_provider` (`none | cloudflare | resend | ses`) are independent and record intent only: switching never touches DNS; each provider's Setup does, and **Clean up** removes an unselected provider's config.

- Sending: `sendThroughProvider` (`src/lib/email/outbound-provider.ts`) after `getOutboundProviderConfig(env, from)`. Resend and SES rewrite Message-IDs, so `providerMessageId` stores the one replies will carry.
- Receiving from Resend/SES enters through `intakeProviderMail` (`provider-intake.ts`) and then `intakeIncomingMail`. These providers cannot be rejected to, so reject and size limits drop the message and `forward` is unavailable. `/api/inbound/resend` verifies the Svix signature; `/api/inbound/ses` is an SNS endpoint guarded by a URL token and the topic ARN.
- One MX owner per domain: `publishMx` (`receiving-dns.ts`) throws `MxConflictError` (409 `MX_CONFLICT`); the UI confirms and retries with `replaceMx`.
- `src/lib/aws/` is a hand-rolled SigV4 client (tested in `tests/provider-aws-resend.test.mjs`), no AWS SDK. SES sending is SESv2; receipt rules exist only in SES v1, so receiving uses `awsQuery`.

### Routing rules have two scopes

- **`domain`**: `resolveInboundAddress` (`src/lib/email/routing.ts`) evaluates `reject` rules first, then exact mailbox and alias lookup, then `forward`/`store` catch-alls, by descending `priority` then oldest. The phase split stops a `*` catch-all shadowing real mailboxes; preserve it.
- **`mailbox`**: `resolveInboxRuleDestination` after delivery (folder, spam, trash).

Both queries filter on `scope`, so new rules must set it. `forward` and `reject` run in `worker.ts`, never in the queue consumer.

### Cloudflare is a live dependency

Domain and mailbox management call the Cloudflare API at runtime (`src/lib/cloudflare-api.ts`, `src/lib/domains/`): Email Routing DNS, sending subdomains, and routing rules targeting `CF_EMAIL_WORKER_NAME`. `CF_EMAIL_WORKER_NAME`, the Worker `name` and the `WORKER_SELF_REFERENCE` service in `wrangler.jsonc` must agree (service bindings need a literal). Auth is `CF_TOKEN`, or legacy `CF_EMAIL` + `CF_API_KEY`.

### Database: D1 unless `DATABASE_URL` says otherwise

User docs: `docs/databases.md`.

- `resolveDatabaseConfig` (`src/db/dialect.ts`) maps `DATABASE_URL` (+ `DATABASE_DRIVER`, `DATABASE_AUTH_TOKEN`, or `HYPERDRIVE`) to `sqlite | postgres | mysql`. `withDatabase(env)` replaces `env.DB` with an `ExternalDatabase`; callers always read `env.DB`.
- `src/db/schema/index.ts` is written against a kit (`schema/kits.ts`); `schemaDialect()` picks the builders on first import (`MAILFLARE_DB_DIALECT` forces it for tooling). Tables are typed as SQLite whatever the dialect, so use only query-builder calls all three share. Timestamps are seconds in a `bigint`, booleans native.
- `src/db/drivers/*` are executors; `external.ts` feeds them to drizzle's proxy drivers and to `CompatDatabase` (`d1-compat.ts`), which keeps raw `env.DB.prepare` calls working.
- `compat.ts` adds `db.run/all/get/values/batch` and, on MySQL, shims `onConflictDo*`/`returning()`. A claim (`update ... where status = 'pending' returning`) is lost when `affectedRows` is 0, which relies on mysql2's default `FOUND_ROWS` client flag (affected = matched rows). Nothing sets it explicitly; do not disable it.
- Raw SQL must run on all three: use `src/db/sql.ts` (`insensitiveLike`, `excluded`, `greatest`, `concatText`, `matchNothing`, `escapeLike`, ...) and `src/db/introspect.ts`. No bare `0`/`1` booleans, no `x = 0` on boolean columns, no `||` concatenation, quote reserved words (`key`, `read`, `repeat`, `change`), no raw `ON CONFLICT ... SET col = col + 1`. Match driver errors via `src/lib/database-errors.ts` (`isMissingTableError`, `isMissingColumnError`; drizzle puts the driver message on `cause`, so `String(error)` misses it).
- Search: SQLite uses the FTS5 table `messages_fts`, kept by triggers (migration 0030), queried by `buildSearchConditions` (`src/lib/search/conditions.ts`); PostgreSQL/MySQL fall back to `LIKE`. `wrangler d1 export` fails on virtual tables; the app's JSON backup does not.

### Schema and migrations

Each dialect has its own directory: `drizzle/migrations/` (SQLite, full history, ledger `d1_migrations`), `drizzle/migrations-pg/` and `drizzle/migrations-mysql/` (generated `0000_baseline` plus hand-written `0001_triggers_and_seeds`, ledger `mailflare_migrations`). For a schema change:

1. `npm run db:generate`, `db:generate:pg`, `db:generate:mysql`. `drizzle-kit generate` currently prompts about a SQLite snapshot rename conflict, so recent SQLite migrations are hand-written in the generated style.
2. Behaviour SQLite implements with triggers on `messages`, `folders`, `mailboxes` or `mailbox_aliases` (JMAP change log, `trashed_at`, search) needs equivalent hand-written PostgreSQL and MySQL migrations.
3. `npm run db:bundle`. It writes `src/lib/migrations/bundle.json` (gitignored, regenerated by every dev/build script), `bundle-postgres.json` and `bundle-mysql.json` (committed; commit them). PG/MySQL split only on `--> statement-breakpoint` because function bodies contain semicolons.
4. `node --test tests/*.test.mjs` (`database-dialects.test.mjs` fails on dialect drift or a stale bundle) and, with a database, `npm run db:smoke -- <DATABASE_URL>`.

Never edit an applied migration. `/api/setup/prepare`, the admin migration endpoint and non-SQLite self-hosted start share `src/lib/migrations/service.ts`; setup only initializes an empty database. Self-hosted SQLite applies `drizzle/migrations` at start (`server/runtime/migrate.ts`).

### Backups

When a migration creates, renames or removes a table, update in the same change: `BACKUP_TABLES` and `INTERNAL_TABLES` (`src/lib/backups/export.ts`), `BACKUP_TABLE_GROUPS` (`table-groups.ts`) and `DatabaseBackupTable` (`types.d.ts`). Each backed-up table is in exactly one group; `BACKUP_TABLES` is in foreign-key order. Exclude only derived or internal tables (e.g. `jmap_changes`, `import_jobs`, `messages_fts%`) and say why. Older backups must stay restorable.

### Object storage is `env.BUCKET`

Every blob goes through `env.BUCKET` with the R2 API. `withStorage` (`src/lib/storage/index.ts`) swaps in `B2Bucket` (S3 API; serves Backblaze B2 and AWS S3) when `B2_*` or `S3_*` config is present. It implements only the methods the app calls; add any new R2 method there. Never read `cloudflare:workers` env directly for storage.

### Two runtimes, one code path

Code reaches bindings through `getEnv()` / `getEnvAsync()` (`src/lib/cloudflare.ts`), then `getDb(env)`. On Workers that is the native env; self-hosted, `server/index.ts` builds the same shape (`server/runtime/env.ts`: better-sqlite3 D1 wrapper, file bucket, nodemailer or Cloudflare REST `EMAIL`, in-process queues including `AGENT_QUEUE`, a WebSocket hub for the Durable Object) and `getNodeEnv()` returns it. The few divergences check `isNodeRuntime(env)`. Without Cloudflare credentials, domains are provisioned as `"manual"` (`src/lib/domains/provision.ts`). Off Workers, inbound mail arrives via the SMTP listener (`server/runtime/smtp.ts`) or the signed `/api/inbound` webhook from `deploy/cloudflare-email-relay`. The Node build aliases `cloudflare:workers` to `server/runtime/cloudflare-workers.ts` only when `MAILFLARE_RUNTIME=node`, and outputs to `.next-node`.

### Assistant, auto-drafts and MCP

Design and status: `AGENTIC.md`; user docs: "Email assistant and MCP" in `docs/deployment.md`. Code is in `src/lib/agent/` (model loop, tools, jobs, approvals) and `src/lib/mcp/` (served at `/mcp`, `src/app/mcp/route.ts`). Models run on the Workers AI `AI` binding (`src/lib/agent/model.ts`, `provider.ts`). Auto-draft jobs are queued on `AGENT_QUEUE` and recovered by the five-minute cron. Agent output is always a draft: every send needs explicit human approval in Mailflare, and MCP `request_send` only returns a review URL.

### Background jobs

- **Imports:** `/api/import/messages` and `/api/import/imap` only create an `import_jobs` row and return 202. `processImportJob` (`src/lib/import/jobs.ts`) handles one chunk per `import.run` message, stores the resume `cursor`, and enqueues the next chunk. Uploads are staged as `import-jobs/<id>/<n>.bin`. IMAP passwords ride in the queue message, never the database. Chunk size halves on errors or redelivery and grows back after clean chunks. `sweepImportJobs` fails jobs idle 30 minutes and prunes after 7 days.
- **Follow-ups:** `deliverEmail` arms a `follow_ups` row once the message is actually out; `runFollowUpReminders` (`src/lib/follow-ups/service.ts`) marks rows `due` or `replied`.
- **Calendar reminders:** `runCalendarReminders` (`src/lib/calendar/reminders.ts`) sends Web Push via `sendPushContent`; `last_reminded_start` is claimed with a conditional update so overlapping runs never notify twice.
- **Webhook retries:** `src/lib/email/webhooks.ts` records each attempt on `webhook_deliveries` and re-enqueues failures onto `OUTBOUND_QUEUE` with backoff; `runDelivery` is shared with the manual retry endpoint.

Optional features degrade on older databases: readers detect a missing table or column and return nothing instead of failing.

### JMAP and mobile

`handleJmapRequest` (`src/lib/jmap/handler.ts`) owns `/jmap/*` and `/.well-known/jmap` (the Next routes only delegate). Auth is a `jmap`-scoped API key via `authenticateApiRequest` (`src/lib/api/key-auth.ts`). States are positions in `jmap_changes`, written only by triggers (migration 0064, PG/MySQL `0001_triggers_and_seeds`); never write it from application code. New messages from `Email/set`/`Email/import` always land in exactly one Drafts mailbox. `email-query.ts` answers `header` filters from columns and throws `unsupportedFilter` for others: never drop a filter condition silently.

`POST /api/auth/device` returns a `kind = 'device'` API key for mobile apps; `PUT /api/mobile/push` registers APNs tokens or relay handles (`mfr1.…`, `src/lib/push/relay.ts`). `sendNativePush` (`src/lib/push/native.ts`) goes to APNs directly with `APNS_*` secrets, else via `APNS_RELAY_URL`.

### Auth and access control

- **Session cookie** (`ep_session`, `src/lib/auth/`): `requireUser` *throws* (a 500); prefer `requireSessionUser` from `src/lib/api/auth.ts`, which returns a 401.
- **API key**: `authenticateApiKey` + `requireScope` (`src/lib/api/auth.ts`) for `/api/v1/*`.
- Mailbox content goes through `src/lib/mailboxes/access.ts` (`getMailboxAccessLevel`, `listAccessibleMailboxIds`), covering ownership and `mailbox_access` sharing. Scope message queries by accessible mailbox IDs, not `userId` (see `src/app/api/messages/route.ts`). Mailbox settings use `getMailboxSettingsAccess`, which never grants message access.
- Password reset and TOTP: `src/lib/auth/password-reset.ts`, `totp.ts`; system mail goes out through `sendSystemEmail` and never lands in Sent. Password and MFA changes call `deleteUserSessions`, which also revokes device keys.

### Other things that are easy to get wrong

- Folders are mostly virtual: `messages.status` (`received`, `sent`, `draft`, `spam`, `trash`, `archived`) drives folder views; `folderId` is for user folders.
- Read receipts: `deliverEmail` injects the pixel only into the HTML given to the provider; the stored Sent copy never contains it.
- Spam: `analyzeSpam` (`src/lib/spam/engine.ts`) sums signals and applies `SPAM_THRESHOLDS`. Authentication results are trusted only from the receiving side. Keep regional brands out of `impersonation.ts`.
- Licensing: `getLicenseEntitlements` (`src/lib/licenses/`) gates custom branding.
- Self-update: the admin overview dispatches `.github/workflows/deploy-update.yml` in the installation repo. It replaces the tracked tree with the upstream default branch (keeping history and this repo's copy of that workflow) and pushes; the Cloudflare Git integration deploys. It does not migrate. CI here runs only on the self-hosted `[self-hosted, macOS, ARM64]` runner.

## Conventions

- Tabs for indentation. `@/*` maps to `src/*`.
- Split types and pure helpers into sibling `*-types.d.ts` and `*-utils.ts` files for anything non-trivial.
- API routes return `NextResponse.json({ error: "..." }, { status })`; there is no shared error helper.
- UI is Tailwind v4 + shadcn/Radix in `src/components/ui/`. `DialogContent` has no max height: add `max-h-[calc(100vh-4rem)] overflow-y-auto` to any dialog with more than a few fields.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
