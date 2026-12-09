# Threat model

Scope: the stack on a single Coolify server (`web`, `api`, `builder`, `migrate`, Neon Postgres), as of Phase 1's first release: accounts, two-factor, passkeys, organizations, invitations, roles and the audit log. It is reviewed again at the start of each phase.

## Assets

| Asset | Why it matters |
|---|---|
| Server and Coolify host | Root here means every container, every secret and the deploy pipeline |
| Neon connection strings | Full read/write access to all platform data |
| Visitors' model API keys (pasted into the Test step) | Their money; held in builder memory only |
| Accounts: sessions, password hashes, TOTP secrets, passkeys | Taking over an account means taking over its orgs |
| Platform data: users, orgs, members, audit log (later: saved harnesses) | Privacy and integrity of customers' agents |
| `BETTER_AUTH_SECRET` and the token-signing keys | Forge sessions or API tokens for anyone |
| Build pipeline and agent binaries | A tampered binary runs on users' machines with their keys |
| Availability on a 2 vCPU / 4 GB box | One noisy visitor can starve everyone |

## Trust boundaries

```
Visitor browser ─[1]─▶ Coolify proxy (TLS) ─▶ web ─[2]─▶ api ─[3]─▶ Neon
                                               └──[2]──▶ builder ─[4]─▶ the internet (model APIs, MCP, fetch tool)
                                               └──[6]──▶ Cloudflare Worker ─▶ one container per test instance ─[4]─▶ the internet  (optional)
GitHub (main) ─[5]─▶ Coolify build ─▶ images
```

1. **Internet → web.** Everything a visitor sends is untrusted, including headers.
2. **web → api / builder.** Docker network only; neither service has a domain or host port. web calls api with a 5-minute EdDSA token per request; api verifies it against web's JWKS.
3. **api → Neon.** TLS (`sslmode=require`); credentials from Coolify env.
4. **builder → internet.** Visitor-chosen specs make outbound calls; this is the SSRF boundary.
5. **Source → images → deploy.** A push to `staging` or `main` builds the images in GitHub Actions (`GITHUB_TOKEN` with `packages: write`, for that run only), pushes them to public ghcr.io packages and deploys them through Coolify's API with that GitHub environment's `COOLIFY_TOKEN`. Whoever can push to those branches, or change the workflow, decides what runs; the `production` environment accepts `main` only. Images carry no secrets.
6. **web → test-instance Worker (optional).** Over the internet to a `workers.dev` address. web adds a shared secret (`PREVIEW_EDGE_SECRET`) and the signed-in user's ID; the Worker answers 404 without the secret, and the secret never reaches the container. The Worker keys its limits on that user ID, so the secret must stay with web.
7. **builder → build Worker (optional).** Over the internet to a `workers.dev` address. The builder sends a spec and a target with a shared secret (`BUILD_EDGE_SECRET`) and signs whatever binary comes back, so a forged response would carry our signature. The Worker answers 404 without the secret; the compiler containers hold no keys and have no internet access.
8. **api → worker.** Internal network only. After queuing a job the API calls the worker's `POST /internal/wake` with `WORKER_INTERNAL_TOKEN`; without it the worker answers 404. A wake only makes the worker look at the queue sooner, so a forged one costs a few queries at most.

## STRIDE

| # | Threat | Where | Mitigation (now) | Planned |
|---|---|---|---|---|
| S1 | Spoofed client IP to dodge rate limits | builder | Client IP from the last `X-Forwarded-For` hop (the one Coolify's proxy appended); Next.js's proxy passes XFF through without adding to it. Behind Cloudflare, `CF-Connecting-IP` is used only when the request carries the shared `EDGE_SECRET`, which is removed before requests are passed on | Rate limits move to the edge (Cloudflare) |
| S2 | Spoofed `Host` for poisoned OG/canonical URLs | web | `SITE_URL` pins `metadataBase`; header fallback is regex-validated | — |
| S3 | Account takeover: credential stuffing, weak or breached passwords | web | Better Auth; 12-character minimum; breached passwords refused (Have I Been Pwned k-anonymity check); 5 sign-in attempts a minute per IP; optional Turnstile; TOTP two-factor with backup codes; passkeys | Owners can require 2FA for an org; Argon2id (Better Auth's default scrypt today) |
| S4 | Stolen session cookie | web | HttpOnly, Secure (`__Secure-` prefix on HTTPS), SameSite=Lax; refreshed every 30 min, 14-day lifetime; sessions page with per-device and "everywhere else" sign-out; password change or reset revokes other sessions | `__Host-` prefix |
| S5 | Forged or replayed API token | api | EdDSA only (no `none`/HMAC confusion), issuer, audience, expiry (≤10 min lifetime, 30 s leeway) and key id checked; role read from the database on every request, never from the token | mTLS between services (plan, at the server split) |
| S6 | Unverified email claims an invite or an org | web | Email must be verified to sign in, create an org or accept an invite; an invite only works for a signed-in user whose verified email matches; OAuth accounts link only on provider-verified emails | — |
| T4 | Cross-site request forgery | web | Better Auth checks Origin against `SITE_URL` on every mutating auth call; server actions check Origin; SameSite=Lax cookies; pages on other domains redirect to `SITE_URL` | — |
| T5 | Privilege escalation inside an org | web, api | Role table enforced by Better Auth on member and invite calls, plus hooks: only owners can create, promote to, demote or remove owners; an org always keeps an owner; one deny-by-default `authorize()` in the Go API with a test over every role × action pair and a test that it matches the web table | — |
| T6 | Tampering with harness history | api, db | Versions are immutable (no UPDATE or DELETE privilege or policy for the tenant role) and carry a SHA-256 of the canonical spec; only valid specs (`spec.Validate`) become versions; promoting to production needs the owner or admin role; every create, rename, delete, version, restore and promotion is audited | Signed versions and approval flows for developers' production promotions |
| T7 | Cross-site writes to the builder's autosave endpoint | web | Route handlers that change data refuse any request whose `Origin` is not `SITE_URL`'s (server actions get this check from Next.js); SameSite=Lax cookies; drafts carry a revision, so a stale or replayed save is refused | — |
| T1 | Tampered migration or schema drift | migrate | Migrations are committed SQL; CI fails on drift and applies them twice | Migration review in PR template |
| T2 | Malicious change reaches staging | CI/CD | CI must pass; deploys only from `main` | Branch protection with required checks and reviews |
| T3 | Tampered agent binary | builder | Built from embedded, pinned source with no network (`GOPROXY=off`); spec embedded at build time; builds of saved versions are signed with minisign (Ed25519 over BLAKE2b-512; the trusted comment names the file) and the public key is published at `/signing-key.pub`; the SHA-256 of every build is recorded per org and audited; CI checks our signatures with the real `minisign`. With remote builds, the compile runs in edge/builder's containers (no keys, no internet, reached only through the Worker with `BUILD_EDGE_SECRET` over HTTPS); the builder signs what returns, so that secret and the Cloudflare account are part of the signing chain | SBOMs; signing key in a KMS or HSM |
| S7 | Our cloud identity is abused against customer accounts | api | Tokens from our OIDC issuer (RS256 with an RSA-3072 key, in a Coolify secret) live 5 minutes and are minted per action; each customer role trusts only the subject `org:<org>:connection:<id>` with audience `sts.amazonaws.com`; role permissions are limited to resources tagged with that connection and named under `openharness/<connection>`; only owners and admins create or verify connections; every connection, deploy, key and destroy is audited | Signing key in OpenBao/KMS on a separate host (plan); alerts on unusual token issuance |
| S8 | Forged or replayed agent heartbeats | api | Per-deployment tokens, stored as SHA-256 in a table the tenant role can't read; heartbeats rate-limited per deployment (20 s); bounded, validated counters; rejected once the deployment is destroyed | Token rotation on every secret sync (2c) |
| T9 | Endpoint keys leak from OpenHarness | api, runtime | Keys shown once; only SHA-256 stored; the agent's secret carries `sha256:` entries, compared in constant time; revocation reaches the agent within 5 minutes | Per-key scopes and rate limits |
| T10 | Code injected into a customer's instance | worker | User data built only from values checked against strict patterns (URL, SHA-256, hostname, ARN, slug), tested with shell-injection inputs; the agent binary and Caddy are verified against pinned hashes before they run; both run as unprivileged systemd services with ProtectSystem=strict | Signature check of the agent with minisign on the instance |
| I9 | Secrets leak from a deployment | worker, runtime | No secrets in user data or launch configuration (tested); the instance role can read only its two secrets; IMDSv2 only, hop limit 1; Pulumi state encrypted with a passphrase; AWS credentials reach Pulumi only through its process environment, never the state; the customer's model keys stay in their account, in a secret OpenHarness never reads | Pulumi state in R2 with OpenBao transit (plan) |
| I10 | Backups leak or are destroyed | worker, builder | Database dumps and deployment state go to a private R2 bucket with its own key, which the builder (it processes users' specs) does not have; deployment state is encrypted before upload with a passphrase kept elsewhere; dumps contain no plaintext passwords, API keys or tokens | Object lock or a write-only key, so a compromised worker can't delete old backups; client-side encryption of dumps |
| I8 | Conversation data leaves a customer's deployment | runtime | Heartbeats carry aggregate counters only (requests, errors, tokens, latency buckets), checked by a test; model keys live in the customer's AWS Secrets Manager and are read with the instance role | — |
| T8 | Download links shared, guessed or replayed | builder, api | Links are HMAC-SHA256 over the artifact key and expiry with a key derived from `BUILDER_INTERNAL_TOKEN`, valid 10 minutes; minted only by the API for members with the build permission in the artifact's org; artifacts are named by an unguessable 256-bit key; the builder's `/internal/*` endpoints need the shared token and the web app refuses them from outside | Per-user link binding |
| R1 | No record of who did what | all | Append-only `audit_events` per org (org created or renamed, invites sent, cancelled or accepted, roles changed, members removed) with actor, IP and user agent; no update or delete policy, so rows cannot be changed even by the app; kept after the org is deleted. Structured JSON logs with request IDs, passed web → api | Account-level security events (2FA changes, new devices) and CSV export |
| I1 | Neon credentials leak | api, migrate | Only in Coolify env; never logged (migrate logs no URL; api logs driver errors server-side only and returns generic errors) | Separate least-privilege roles for migrate and api |
| I2 | Server secrets exfiltrated by a visitor's spec | preview | Public mode: env lookups return empty; no shell or stdio MCP in previews; the hosted app runs test instances on Cloudflare Containers (one microVM each, no secrets); self-hosted, they run in the `preview` service (docker-compose.preview.yml), which has no secrets and no volume and shares a network only with web (Coolify may attach its own network too, so the private-address refusal (I3) is what holds there); the builder (signing key, internal token) refuses test instances | — |
| I3 | SSRF to cloud metadata or internal services (`api:8080`, Coolify) | builder | Destination checked after DNS: loopback, private, link-local, CGNAT and multicast refused | Egress proxy with an allowlist |
| I4 | XSS steals data or acts as the user | web | Nonce-based CSP with `strict-dynamic`, no inline scripts; React escaping; `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` | Port the builder UI so it gets the same CSP (it has its own, older headers) |
| I5 | Visitor's API key leaks | builder | Held in memory per test instance; never written or logged; HTTPS only; `Referrer-Policy` | Phase 1: encrypted vault (envelope encryption) for saved keys |
| I6 | Account enumeration | web | Password reset answers the same whether or not the account exists; invite pages answer "not found" for both missing invites and invites addressed to someone else | Same treatment for sign-up |
| I7 | One org reads another org's data | api, db | Postgres row-level security on tenant tables (`audit_events`, `harnesses`, `harness_versions`, `harness_environments`, `builds`, `cloud_connections`, `deployments`, `deployment_events`, `endpoint_keys`, `usage_daily`) keyed on a per-transaction `app.org_id`; references between tenant tables are composite `(id, org_id)` foreign keys, because foreign-key checks ignore RLS; tenant transactions run as `openharness_tenant` (no login, no BYPASSRLS, minimal grants), so RLS holds even if the connecting role is a superuser or has BYPASSRLS; the API returns 404 (not 403) to non-members; tested in CI as a superuser and locally as an owner role | Keep RLS, the tenant role and composite `(id, org_id)` foreign keys on every new tenant table |
| D1 | Build or preview floods exhaust the server | builder, web | Builds and test instances need a signed-in, verified account (checked in `web`; the builder's anonymous UI and open build endpoint are unreachable); a per-org download quota; per-IP buckets (20 builds/h, 30 previews/h, 120 messages/h), global caps, `BUILD_CONCURRENCY=1`, container CPU/memory limits. On Cloudflare Containers, the same preview limits per user in the Worker (2 running, 30 starts/h, 120 messages/h), containers stopped after 30 idle minutes and an hour at most | Cloudflare WAF and rate rules; job queue (River) |
| D2 | Large or slow request bodies | api, web | API caps bodies at 1 MB and sets read/write timeouts | Edge body limits |
| D3 | One service's crash cascades | all | Liveness checks don't depend on the DB; the product site is a separate static deployment, so it stays up when the app or database is down | — |
| E1 | Container escape from a preview | preview | Own service on a distroless image (no shell, no toolchain), non-root, read-only root filesystem, all capabilities dropped, `no-new-privileges`, pids/CPU/memory limits, gVisor (`runsc`) when `PREVIEW_RUNTIME=runsc` (checked in CI). Optionally one Cloudflare Containers microVM per test instance, so visitors share no process or kernel | Phase 4 moves them to their own server or per-visitor microVMs |
| E2 | Privilege inside the database | api, web | RLS forced on tenant tables (see I7); auth tables are read only by the app's own code paths | Separate least-privilege roles for migrate, web and api |

## Security headers (as served)

- **web:** HSTS (2 years, preload), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment and USB off), `Cross-Origin-Opener-Policy: same-origin`, and a per-request nonce CSP from `src/proxy.ts`.
- **api:** `default-src 'none'; frame-ancestors 'none'` CSP, `nosniff`, `DENY`, `no-referrer`, `Cache-Control: no-store`.
- **builder** (`/build` and its assets): its own headers from public mode.

## Secrets handling

- Secrets live only in Coolify environment variables (encrypted at rest by Coolify). They are never committed; `.env*` files are excluded from Git and from every Docker build context.
- Images contain no secrets. The agent spec and binaries never contain secrets; agents read keys from their own environment at run time.
- `BETTER_AUTH_SECRET` signs sessions and encrypts the token-signing private keys at rest in the `jwks` table. Rotating it signs everyone out; clear `jwks` at the same time so new keys are generated.
- Pooled (`DATABASE_URL`) and direct (`DATABASE_URL_UNPOOLED`) Neon strings are separate variables, so the direct one can later be limited to `migrate`.
- Rotation: reset the Neon role password, update both variables in Coolify, redeploy. No code change is needed.
- `npm audit --omit=dev --audit-level=high` runs in CI; Go modules are pinned by `go.sum`.

## Known gaps (accepted for now)

- Access tokens between `web` and `api`, and download signatures (minisign), use Ed25519, which the NSA's December 2026 advisory does not list as approved. No practical attack is public; the tokens live 5 minutes on a private network. Move both to a post-quantum or approved algorithm when the libraries support it.
- Cloudflare's firewall is optional, and the origin still answers requests sent straight to its address, so those skip the firewall (not the app's own limits).
- The legacy builder serves its own HTML with its own, looser headers until the React port.
- No error tracking or tracing yet (structured logs and health checks only).
- Rate limits are kept in the web process's memory: they reset on restart and won't be shared across instances (fine on one server; Redis when there are more).
- Passwords are hashed with scrypt (Better Auth's default) rather than the plan's Argon2id.
- Self-hosted with docker-compose.preview.yml, test instances of different visitors share one `preview` process (separated by per-instance temp directories, not by the kernel).
- gVisor is opt-in per server (`PREVIEW_RUNTIME=runsc`) until it is installed on every host.
- The download-signing key lives on the builder's volume (or in a Coolify variable), not in a KMS.
