# openharness-web

The Next.js app for OpenHarness (app.openharness.tech): accounts, organizations and settings; `/` goes to the dashboard. The product site is a separate repo, [openharness-dev/openharness.tech](https://github.com/openharness-dev/openharness.tech). It passes `/build` and every path it doesn't handle to the original Go builder (`cmd/openharness`) until the builder's React port lands.

| Path | What |
|---|---|
| `src/proxy.ts` | Per-request CSP nonce, request ID, client IP, and the redirect from other domains to `SITE_URL` |
| `src/lib/auth.ts` | Better Auth: email + password, GitHub/Google, 2FA, passkeys, orgs, invites, API tokens |
| `src/lib/session.ts` | Data-access layer: `requireUser()`, `requireOrg()`, `can()`; every page and action goes through it |
| `src/lib/permissions.ts` | Roles (owner, admin, developer, viewer, billing); mirrored in `services/api/authz.go` |
| `src/lib/audit.ts` | Appends audit events under row-level security |
| `src/app/(app)/harnesses/` | Saved harnesses: list, versions, environments, compare (data from the Go API) |
| `src/components/editor/` | The harness editor (the builder, ported): field kit bound to spec paths, steps, autosave and live validation |
| `src/lib/spec.generated.ts` | Spec types generated from the Go structs (`go run ./cmd/spectypes` in `services/api`); CI fails if stale |
| `src/app/api/app/harnesses/` | JSON endpoints for the builder's autosave and spec downloads (session + same-origin checks) |
| `next.config.ts` | Security headers and the rewrites to the builder |
| `src/env.ts` | Server-only environment, validated with zod |
| `src/lib/api.ts` | Server-only client for the Go API, with a 5-minute token per request |
| `src/db/schema.ts` | Drizzle schema; migrations live in `drizzle/` |
| `scripts/migrate.mjs` | Applies migrations (the `migrate` service in Compose) |

## Develop

Node 22+ and a Postgres 16+. Run the builder and the API first (see [docs/DEPLOY.md](../../docs/DEPLOY.md#running-the-stack-locally)), then:

```bash
npm ci && cp .env.example .env.local
```

Fill in `DATABASE_URL` and `BETTER_AUTH_SECRET` in `.env.local`, then:

```bash
npm run db:migrate && npm run dev
```

Without `SMTP_URL`, emails (verification links, invites, password resets) are printed to the dev server's log.

`BUILDER_INTERNAL_URL` is read at build time (rewrites are compiled in); it defaults to `http://builder:7070`, the Compose service.

## Database

Change `src/db/schema.ts`, then:

```bash
npm run db:generate
```

Commit the generated SQL in `drizzle/`. CI fails if the schema and migrations drift. Migrations run with `DATABASE_URL_UNPOOLED` (Neon's direct connection), falling back to `DATABASE_URL`.

## Checks

```bash
npm run lint && npm run typecheck && npm run build
```
