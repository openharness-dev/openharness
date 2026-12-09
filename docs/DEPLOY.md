# Deploying OpenHarness (Coolify, single server)

This repo is the app at **app.openharness.tech**. The product site at **openharness.tech** is a separate static site with its own repo and Coolify resource: [openharness-dev/openharness.tech](https://github.com/openharness-dev/openharness.tech) (its README has the deploy steps). Both run on the same server.

OpenHarness runs as one Docker Compose stack on a single Coolify server (the production plan's single-server phase). Next.js is the front door; the original Go builder keeps serving the agent builder behind it until its React port lands.

```
Internet ─▶ Cloudflare (optional) ─▶ Coolify proxy (Traefik, HTTPS) ─▶ web :3000 (Next.js) ──────────▶ Neon Postgres
                                                                       ├─ sign-in, dashboard, settings (nonce CSP)        
                                                                       ├─ /api/auth/*      accounts, orgs, 2FA, passkeys, JWKS
                                                                       ├─ server code ─(5-min token)─▶ api :8080 (Go) ─▶ Neon
                                                                       └─ /build and everything else ─▶ builder :7070 (Go)
migrate (one-shot) ─▶ applies ./apps/web/drizzle migrations before api and web start
```

| Service | What | Port | Memory limit |
|---|---|---|---|
| `migrate` | Applies database migrations, then exits | none | 256 MB |
| `api` | Go control-plane API (`services/api`); internal only | 8080 | 256 MB |
| `builder` | The original Go builder (`cmd/openharness`): binary builds, signing and downloads (compiles can move to Cloudflare, see below) | 7070 | 2 GB |
| `web` | Next.js app (`apps/web`); the only service with a domain | 3000 | 512 MB |

## Server size

- **Today:** 2 vCPU / 4 GB with **4 GB of swap** runs the whole stack for an alpha or early beta. Idle use is about 1.6–2 GB including Coolify; a build overlapping several previews leans on swap.
  ```bash
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- **Move load off the server before resizing it.** Test instances and builds can run on Cloudflare Containers ([test instances](#test-instances-on-cloudflare-containers), [builds](#builds-on-cloudflare-containers-optional)). Building Docker images in CI instead of on the server is planned for the same reason.
- **Resize to 4 vCPU / 8 GB** only if swap still stays above 1 GB, p95 latency passes 300 ms, or builds queue for more than 30 s after that. Then raise the builder to `cpus: "3"`, `memory: 4g` and `OPENHARNESS_BUILD_CONCURRENCY: "2"`.
- **CPU limits must never add up past what one service could use alone on the host:** a single limit above the host's CPU count stops Docker from starting that container.
- **Disk:** about 1 GB for the build cache (≈600 MB once all six targets are warm), plus images (~1.5 GB for the builder, which carries the Go toolchain; ~250 MB for web).

## Database (Neon)

1. Create a project at [neon.tech](https://neon.tech) (free tier), in the region closest to your server.
2. From **Connection details**, copy two strings:
   - the **pooled** connection string (host contains `-pooler`) → `DATABASE_URL`
   - the **direct** connection string (pooling off) → `DATABASE_URL_UNPOOLED`
3. Paste them only into Coolify's environment variables (below). They are secrets: never commit them or send them anywhere else.

**Scale to zero.** Neon suspends a compute after 5 minutes without queries and bills only while it runs, so an idle staging or quiet production costs next to nothing. Nothing in the stack queries it on a timer: health checks don't touch the database, and the deploy worker runs its job queue only while there are jobs (see Worker settings). The API and worker close idle connections after 4 minutes, before Neon does.

Migrations live in `apps/web/drizzle` (generated from `apps/web/src/db/schema.ts` with `npm run db:generate`). The `migrate` service applies them on every deploy; if it fails, `api` and `web` do not start and the deploy is marked failed. Coolify's Docker Compose deploys remove the old containers before starting the new ones, so a failed migration takes the app down until a deploy succeeds: check the `migrate` container's log (it names the problem but never the connection string), fix it, and redeploy.

Tenant tables (today: `audit_events`) use Postgres row-level security keyed on a per-transaction `app.org_id` setting. Tenant transactions also switch to `openharness_tenant`, a role created by migration 0003 that cannot log in or bypass row-level security, so isolation holds even though the app connects as Neon's owner role. That migration needs the connecting role to have `CREATEROLE`, which Neon's default owner role has.

## Email (SMTP)

Sign-up verification, password resets and invitations are emailed, so production needs SMTP; the web app refuses to start auth without it. Any provider works (Resend, Postmark, Amazon SES, Mailgun, your own server). Set:

- `SMTP_URL`: e.g. `smtps://USER:PASSWORD@smtp.example.com:465` (URL-encode special characters in the password)
- `EMAIL_FROM`: e.g. `OpenHarness <no-reply@openharness.tech>`; the domain must be verified with the provider (SPF and DKIM records), or mail lands in spam.

## Sign-in with GitHub or Google (optional)

Each provider turns on when both its variables are set; the buttons appear automatically.

- **GitHub:** Settings → Developer settings → OAuth Apps → New. Homepage `https://app.openharness.tech`, callback `https://app.openharness.tech/api/auth/callback/github`. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
- **Google:** Google Cloud console → APIs & Services → Credentials → OAuth client ID (Web). Authorized redirect URI `https://app.openharness.tech/api/auth/callback/google`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

A GitHub or Google sign-in links to an existing account only when the provider has verified the same email address.

## Bot protection (optional)

With `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` set (Cloudflare dashboard → Turnstile → Add widget, domain `app.openharness.tech`), sign-up, sign-in and password reset show a Cloudflare Turnstile check. Auth endpoints are rate limited either way (5 sign-in attempts a minute per IP, 5 sign-ups an hour).

## Cloudflare in front of the app (optional)

Cloudflare can proxy `app.openharness.tech`: it absorbs floods, filters bad requests and caches static files. Do the steps in this order, so that the app knows visitors' real addresses before traffic goes through Cloudflare. Otherwise all visitors behind one Cloudflare address share a rate limit.

1. **Shared secret.** Generate one with `openssl rand -hex 32`. In Coolify, set it as `EDGE_SECRET` (secret) and redeploy.
2. **Request header.** In Cloudflare, under **Rules → Overview → Create rule → Request Header Transform Rule**, match **Hostname equals `app.openharness.tech`** and choose **Set static**, header `X-Edge-Secret`, value the same secret. The app believes Cloudflare's `CF-Connecting-IP` only on requests that carry it. Anyone can send requests from Cloudflare's addresses, so an address check would prove nothing.
3. **Zone settings:**
   - SSL/TLS mode **Full**. Not Flexible, which causes a redirect loop, and not Full (strict), which would take the site down if the server's certificate lapsed.
   - **Email Address Obfuscation** off, and Web Analytics' automatic script injection off: both add scripts that our content security policy blocks.
   - **Bot Fight Mode** off. It can challenge programs that must get through: AWS reading `/oidc/*`, agents posting to `/api/agents/heartbeat`, and instances downloading from `/dl/*`. The free plan can't exempt paths from it. [Turnstile](#bot-protection-optional) protects the sign-in forms instead.
4. **Switch the `app` DNS record to Proxied.** Leave `app.staging` on DNS only: the free certificate covers one level of subdomain, so `app.staging.openharness.tech` would stop working.
5. **Check:** sign in, then look at the session's address under **Settings → Account**. It should be your own, not Cloudflare's.

To undo it, set the record back to **DNS only**.

Cloudflare ends a request that stays silent for about two minutes. Builds can take longer, so they continue in the background and the page asks again until they are done.

The server's own address still answers directly, so this doesn't stop an attacker who knows it. The app's own rate limits and sign-in checks apply either way. Coolify renews the server's certificate over HTTP; if renewals fail behind the proxy, install a Cloudflare Origin CA certificate in Coolify.

## Coolify setup

1. **DNS:** add an A record for `app.openharness.tech` pointing at the server (and keep the existing `openharness.prakhargurunani.com` if you want it to redirect).
   Accounts live on one origin, `SITE_URL`: sign-in cookies, passkeys and API tokens are tied to it. Requests on any other domain attached to `web` are redirected there (308, same path), so an old domain keeps working as a redirect. The app's own `/` goes to the dashboard (or sign-in).
2. **Resource:** Docker Compose build pack, `docker-compose.yml`, branch `main` (production) or `staging`. The compose file pulls prebuilt images from ghcr.io, and GitHub Actions starts each deploy once they are pushed (see [Prebuilt images](#prebuilt-images)), so turn **Auto Deploy** off under Advanced: a webhook deploy would start before the new images exist. After pulling a new version of the compose file, click **Reload Compose File**.
3. **Domains:** only on the **`web`** service, port **3000**: `https://app.openharness.tech:3000` and `https://openharness.prakhargurunani.com:3000` (the port is the container port; visitors use plain HTTPS). Remove any domain still attached to the old `openharness` service.
4. **Environment variables** (Coolify lists them after the compose file is loaded):

   | Variable | Value | Secret |
   |---|---|---|
   | `DATABASE_URL` | Neon pooled connection string | yes |
   | `DATABASE_URL_UNPOOLED` | Neon direct connection string | yes |
   | `SITE_URL` | `https://app.openharness.tech` | no |
   | `BETTER_AUTH_SECRET` | 32+ random bytes: `openssl rand -base64 32`. Signs sessions and encrypts the token-signing keys. Changing it signs everyone out, and you must also run `delete from jwks;` so new signing keys are made with the new secret. | yes |
   | `SMTP_URL`, `EMAIL_FROM` | see [Email](#email-smtp) | `SMTP_URL`: yes |
   | `GITHUB_CLIENT_ID`/`_SECRET`, `GOOGLE_CLIENT_ID`/`_SECRET` | optional, see [Sign-in with GitHub or Google](#sign-in-with-github-or-google-optional) | secrets: yes |
   | `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | optional, see [Bot protection](#bot-protection-optional) | secret key: yes |
   | `EDGE_SECRET` | optional, see [Cloudflare in front of the app](#cloudflare-in-front-of-the-app-optional) | yes |
   | `OPENHARNESS_GA_ID` | your GA4 Measurement ID, or empty | no |
   | `BUILDER_INTERNAL_TOKEN` | 32+ random bytes: `openssl rand -base64 32`. The API uses it to ask the builder for signed builds of saved versions over the private network; it also keys the download links. Unset, the **Builds** panel answers "not configured". Use a different value on staging and production. | yes |
   | `OIDC_SIGNING_KEY` | Signs the 5-minute tokens that customers' AWS accounts trust for cloud connections. Generate once per environment (see [Cloud deployments](#cloud-deployments-aws)); changing it breaks every existing connection until it is checked again. Unset: a throwaway key, so connections break on each restart. | yes |
   | `MAX_DOWNLOADABLE_HARNESSES` | optional: how many harnesses an organization can download binaries for, default `1` (`0` = unlimited). More builds of a harness that already has one, other versions and platforms included, are always allowed; deleting a harness frees its place. Per-plan limits replace this with billing. | no |
   | `RUN_DOMAIN` | optional: deployments get `https://<name>.<RUN_DOMAIN>`; default `run.openharness.tech` | no |
   | `PREVIEW_INTERNAL_URL`, `PREVIEW_EDGE_SECRET` | needed for the **Test** step: test instances run on Cloudflare Containers; see [Test instances on Cloudflare Containers](#test-instances-on-cloudflare-containers). Without them the Test step says test instances are unavailable. Read when the app runs, so a redeploy is enough. | secret: `PREVIEW_EDGE_SECRET` |
   | `BUILDER_REMOTE_URL`, `BUILD_EDGE_SECRET`, `BUILDER_TARGET` | optional: compile builds on Cloudflare Containers, then switch the builder to its slim image (`builder-slim`); see [Builds on Cloudflare Containers](#builds-on-cloudflare-containers-optional). | secret: `BUILD_EDGE_SECRET` |
   | `OPENHARNESS_SIGNING_KEY` | optional: a base64 Ed25519 seed for signing downloads. Unset, the builder makes one on first start and keeps it on the volume (see [Signed downloads](#signed-downloads)). | yes |

   The API reads `SITE_URL` too (as the expected token issuer). Enable **"Include Source Commit in Build"** so `SOURCE_COMMIT` reaches the containers.
5. **Volume:** `openharness-data` is created from the compose file and mounted at `/data` in `builder`: the Go build cache, cached version builds (`/data/openharness/artifacts`, pruned 30 days after the last download) and the download-signing key (`/data/openharness/signing.key`).
6. **Deploy**, then open `https://app.openharness.tech`, create an account, click the link in the verification email, and open **Org → Audit log**: it should list "Created the organization". That one page exercises the web app, email, the database, the Go API and its token check.

Health checks come from the Dockerfiles: `web` → `/healthz`, `api` → `/healthz` (liveness; `/readyz` also checks the database), `builder` → `/healthz`.

## Prebuilt images

The server doesn't build anything. `.github/workflows/images.yml` builds the seven images (`web`, `migrate`, `api`, `worker`, `builder`, `builder-slim`, `preview`) on GitHub's runners for every push to `staging` or `main`, pushes them to `ghcr.io/openharness-dev/openharness-<name>` tagged `sha-<first 12 characters of the commit>` and the branch name, and then deploys:

1. It sets `IMAGE_TAG=sha-<commit>` on the Coolify resource for that branch (`staging` → staging, `main` → production).
2. It starts a Coolify deploy and waits for it to finish. Coolify pulls the images (`pull_policy: always`) and restarts the services; nothing compiles on the server.

Setup, once per GitHub environment (`staging` and `production`):

| Name | Kind | Value |
|---|---|---|
| `COOLIFY_TOKEN` | secret | a Coolify API token (Keys & Tokens → API tokens) with read, write and deploy access (read lets the workflow follow the deploy) |
| `COOLIFY_URL` | variable | your Coolify address, e.g. `https://coolify.example.com` |
| `COOLIFY_APP_UUID` | variable | the resource's UUID (in its URL in Coolify) |

Without them the images are still pushed and the workflow notes that it deployed nothing. After the first run, make each `openharness-*` package **public** (the organization's Packages tab → package → Package settings → Change visibility): the server pulls without logging in. The images hold no secrets; every secret arrives as an environment variable at run time.

**Rolling back:** set `IMAGE_TAG` in Coolify to an earlier `sha-…` tag (the package page lists them) and click **Deploy**. **Self-hosting from source** instead: `IMAGE_REGISTRY` points the compose file at another registry, or add the `build:` sections from `docker-compose.local.yml`.

## Cloud deployments (AWS)

Organizations connect their own AWS accounts and deploy a harness environment there. The `worker` service runs the deploy jobs the API queues (River, in Postgres). It uses the Pulumi Automation API, with the Pulumi CLI and AWS provider pinned in its image.

**What a deployment creates** in the customer's account (Starter tier, the default VPC):
- two Secrets Manager secrets:
  - `openharness/<connection>/<name>/platform`, managed by OpenHarness: endpoint key hashes and the heartbeat token;
  - `…/env`, created empty for the customer's model keys and never touched again;
- an instance role that can read only those two secrets;
- a security group with 80 and 443 in;
- an Amazon Linux 2023 instance: IMDSv2 only, encrypted disk.

On first boot the instance downloads the agent (a signed build of the version) and Caddy, checks each against a pinned hash, and runs both as locked-down systemd services. Caddy gets a Let's Encrypt certificate for the hostname. The worker then waits for `https://<host>/healthz` and marks the deployment active. The deployment page tells the customer which keys to put in the `…/env` secret, and the agent picks them up within 5 minutes.

Failures are shown with their step (build, provision, dns, health, destroy). **Retry** repeats that step from whatever already exists.

**How a connection works:**
- OpenHarness runs an OIDC issuer at `SITE_URL/oidc`, with its discovery document and JWKS public through `web`.
- Connecting an account means running our CloudFormation template there. It creates an IAM OIDC provider for that issuer and one role, `OpenHarnessDeployer-…`.
- The role's trust policy accepts only tokens whose subject is `org:<org>:connection:<id>`, with audience `sts.amazonaws.com`.
- Tokens are minted per job and live 5 minutes, so no AWS keys are shared or stored.
- The role can manage only instances and security groups tagged with that connection, secrets under `openharness/<connection>/`, and instance roles under `/openharness/<connection>/`.
- "Verify" assumes the role with a fresh token and makes one read-only EC2 call.

**Before the first connection**, set `OIDC_SIGNING_KEY` in Coolify (secret): an RSA key of at least 3072 bits. P-256 keys are refused (the NSA's December 2026 advisory leaves that curve off its approved list), which disables cloud deployments until the key is replaced. Generate a separate key for each environment:

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 | openssl pkcs8 -topk8 -nocrypt -outform DER | base64 | tr -d '\n'
```

AWS must be able to fetch `https://app.openharness.tech/oidc/.well-known/openid-configuration` over the internet. It is served by the API through `web`; check it after deploying.

**Agents report back** to `SITE_URL/api/agents/heartbeat` with a per-deployment token: counts only, never prompts or replies. The tokens are stored only as SHA-256 hashes, in a table the tenant role can't read.

**Endpoints** are `https://<name>.run.openharness.tech` once DNS is on Cloudflare: the worker creates the A records through Cloudflare's API. Until `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID` are set, each instance uses `https://<its-ip>.sslip.io`, which still has a real certificate.

**Moving openharness.tech's DNS to Cloudflare** (free plan):
1. In Cloudflare, **Add a domain** and enter openharness.tech. It imports the current records. Check that every record from Namecheap is there: `app`, `app.staging`, the root, `send` and `resend._domainkey` (Resend), and the MX and SPF records for email forwarding. Leave the app records **DNS only** (grey cloud), because Coolify's proxy issues their certificates.
2. In Namecheap, under **Domain → Nameservers**, choose **Custom DNS** and enter the two nameservers Cloudflare shows. The change takes minutes to hours.
3. In Cloudflare, create an API token with **Zone → DNS → Edit** for openharness.tech only. In Coolify, set it as `CLOUDFLARE_API_TOKEN` (secret), and the zone id from the domain's overview page as `CLOUDFLARE_ZONE_ID`.

**Worker settings** (Coolify):

| Variable | Value | Secret |
|---|---|---|
| `WORKER_INTERNAL_TOKEN` | random (`openssl rand -base64 32`); shared by `api` and `worker`, which asks the API for 5-minute cloud tokens | yes |
| `PULUMI_CONFIG_PASSPHRASE` | random; encrypts secrets in the Pulumi state on the `worker-data` volume. **Back it up**: without it the stacks can't be updated or removed | yes |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID` | after the DNS move (above) | token: yes |
| `WORKER_INTERNAL_URL` | optional, on `api`: where it wakes the worker; default `http://worker:8090` | no |

**The worker sleeps between jobs.** River, its job queue, would poll Postgres every 2 seconds and keep Neon awake around the clock. So the worker runs River only while there is work: the API calls the worker's `POST /internal/wake` (with `WORKER_INTERNAL_TOKEN`) after it queues a job, and the worker stops River once the queue has been empty for 2 minutes. It also starts on boot, when a retry is due, and every 6 hours as a safety net, so a lost wake delays a job at worst until then. Its log shows `jobs running` and `jobs idle; the database can sleep`.

The worker needs up to about 1 GB of memory while Pulumi runs. On the 4 GB server, that is a reason to resize to 8 GB before the public beta, as the plan says.

## Object storage (Cloudflare R2, optional)

With R2 configured:
- **Finished builds** move there, and downloads come straight from R2 through links that last 10 minutes. Builds are deleted after 30 days. If R2 is unavailable, new builds stay on the server's disk and are served from there.
- **Deployment state** (Pulumi) is copied there after every change. The copies are encrypted with `PULUMI_CONFIG_PASSPHRASE`, so keep that safe. If the worker's volume is lost, the next job for a deployment restores its state first.
- **The database** is dumped there every night and kept for 30 days, separately from the database provider's own backups.

Use two buckets with separate keys, so the builder can't read your backups:

1. In Cloudflare, open **R2** and create `openharness-builds` and `openharness-backups`. For EU data residency, choose **Specify jurisdiction → European Union** on both.
2. Create two API tokens (**R2 → API Tokens → Manage**), each with **Object Read & Write** on one bucket only.
3. Set these in Coolify, then **Reload Compose File** and **Redeploy**:

| Variable | Value | Secret |
|---|---|---|
| `R2_ENDPOINT` | `https://<account id>.r2.cloudflarestorage.com` (EU buckets: `https://<account id>.eu.r2.cloudflarestorage.com`) | no |
| `R2_BUILDS_KEY_ID`, `R2_BUILDS_SECRET` | the builds bucket's token | yes |
| `R2_BACKUPS_KEY_ID`, `R2_BACKUPS_SECRET` | the backups bucket's token | yes |
| `R2_BUILDS_BUCKET`, `R2_BACKUPS_BUCKET` | only if you chose other names | no |

The worker logs `database backed up to object storage` after each backup and `DATABASE BACKUP FAILED` with the reason if one fails. The database user must be able to read every row despite row-level security (Neon's default owner can); otherwise the backup fails rather than saving part of the data.

**To restore**, download the newest `db/….dump` from the backups bucket and restore it into an empty database, using its direct (unpooled) connection string. The role the tenant policies use has to exist first:

```bash
psql "$NEW_DATABASE_URL" -c "create role openharness_tenant nologin nosuperuser nobypassrls noinherit; grant openharness_tenant to current_user"
```

```bash
pg_restore --no-owner --exit-on-error --dbname "$NEW_DATABASE_URL" backup.dump
```

Practice this once before you need it.

## Test instances on your own server (gVisor)

The Coolify deploy runs test instances on Cloudflare Containers (next section) and has no `preview` service. Without Cloudflare, run them on the server with the `docker-compose.preview.yml` override:

```bash
docker compose -f docker-compose.yml -f docker-compose.preview.yml up -d
```

Coolify deploys a single compose file, so this is for plain Docker Compose. The override adds the `preview` service and points `web` at it. That service uses the same binary in a previews-only role, on a distroless image:
- no shell and no Go toolchain;
- no secrets and no volume;
- a read-only filesystem and no Linux capabilities;
- a network shared only with `web`.

The `builder`, which holds the signing key and the internal token, refuses test instances.

On top of that, `preview` can run under [gVisor](https://gvisor.dev) (`runsc`). gVisor puts a user-space kernel between the agent and the host kernel, so a bug in the agent runtime does not reach the host. To turn it on:

1. On the server, install gVisor and register it with Docker:
   ```bash
   curl -fsSL https://gvisor.dev/archive.key | sudo gpg --dearmor -o /usr/share/keyrings/gvisor-archive-keyring.gpg
   ```
   ```bash
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" | sudo tee /etc/apt/sources.list.d/gvisor.list
   ```
   ```bash
   sudo apt-get update && sudo apt-get install -y runsc && sudo runsc install && sudo systemctl restart docker
   ```
   Restarting Docker restarts every container on the server, Coolify included, for a few seconds.
2. Check that Docker lists it. The output should include `runsc`:
   ```bash
   docker info --format '{{json .Runtimes}}'
   ```
3. Set `PREVIEW_RUNTIME=runsc` in the environment (or `.env`) and run the `docker compose ... up -d` command above again.
4. Check that it took effect. The output should be `runsc`:
   ```bash
   docker inspect -f '{{.HostConfig.Runtime}}' $(docker ps -qf name=preview)
   ```

Without `PREVIEW_RUNTIME`, `preview` runs with Docker's default runtime, `runc`, and keeps every other restriction. If `PREVIEW_RUNTIME=runsc` is set on a server without gVisor, the `preview` container fails to start, and so does `web`, which waits for it. Install gVisor first.

The `sandbox` network is only for `web` and `preview`. A platform may also attach every service to its own network (Coolify does). That's why public mode doesn't rely on networks alone: it refuses connections to private addresses after DNS resolution, wherever the preview runs.

## Test instances on Cloudflare Containers

This is where the Coolify deploy runs test instances. Instead of one shared `preview` service, they run on [Cloudflare Containers](https://developers.cloudflare.com/containers/). Each one gets its own small container (a microVM with 1/4 vCPU and 1 GiB), started when the visitor clicks **Test** and stopped 30 minutes after their last message, or an hour after it started, whichever comes first. That isolates visitors from each other and takes test instances off the server.

How it fits together (`edge/preview`):
- The web app forwards `/api/preview` and `/preview/*` to a Worker, adding a shared secret and the signed-in user's ID (`apps/web/src/lib/preview-proxy.ts`). The Worker refuses anything without the secret.
- The Worker names each instance and routes every request for it to a Durable Object of that name, which starts the container and forwards to it.
- The container runs the same binary as `preview`, in edge mode (`OPENHARNESS_PREVIEW_EDGE=1`): one instance, named by the Worker.
- The limits move to the Worker, per user instead of per address: 2 running instances (a third closes the oldest), 30 starts and 120 messages an hour. Each instance also stops an hour after it started, however busy, so a script can't keep one alive for days.
- Public mode still applies inside the container: no server environment, and no private addresses after DNS.

Cost: Containers need the Workers Paid plan ($5 a month). Memory is billed while a container runs, about $0.009 per GiB-hour after the 25 GiB-hours included, so a 15-minute session plus the 30-minute idle stop costs well under a cent. Stopped containers cost nothing.

Setup, staging first:

1. **Workers Paid.** In Cloudflare, **Workers & Pages → Plans**, subscribe to Workers Paid.
2. **A deploy token per environment.** Create one for staging and a separate one for production, so either can be revoked alone: **My Profile → API Tokens → Create Token → Custom token** with these account permissions: **Workers Scripts: Edit**, **Containers: Edit** (listed as *Cloudchamber* in some accounts) and **Workers Observability: Edit**. Under account resources, include your account with **all resources**: a token limited to a domain, zone or particular Workers can list Workers but is refused on each one ("No access to the specified resource"). Copy the **Account ID** from the account's overview page as well.
3. **GitHub environments.** In the repository, **Settings → Environments**, create `staging` and `production`, and in each add these environment secrets (not repository secrets):
   - `CLOUDFLARE_API_TOKEN`: that environment's token;
   - `CLOUDFLARE_ACCOUNT_ID`;
   - `PREVIEW_EDGE_SECRET`: its own `openssl rand -hex 32`.

   On `production`, set **Deployment branches** to `main` only, so a run from another branch cannot use the production token.
4. **Deploy the Worker.** Pushing to `staging` deploys it, or run **Actions → Test instances on Cloudflare → Run workflow** and pick the environment. The first deploy builds and uploads the image and takes a few minutes. The log ends with the Worker's address, `https://openharness-preview-<environment>.<your-subdomain>.workers.dev`.
5. **Point the app at it.** In Coolify, on that environment's resource, set `PREVIEW_INTERNAL_URL` to the Worker's address and `PREVIEW_EDGE_SECRET` to the same value as the GitHub environment secret, then redeploy.
6. **Check it.** Open a harness, go to **Test**, start an instance and send a message. The reply should stream in as before. In Cloudflare, **Workers & Pages → openharness-preview-<environment> → Containers** lists the running container.

The server-side `preview` service was retired from the Coolify deploy on 2026-12-09. To run test instances on a server again, use plain Docker Compose with `docker-compose.preview.yml` (previous section).

## Builds on Cloudflare Containers (optional)

The compile step of every binary build can run on [Cloudflare Containers](https://developers.cloudflare.com/containers/) instead of in the `builder` service. Builds are the heaviest thing on the server (a CPU and up to 2 GB of memory each); moved off it, the `builder` service can switch to an image of about 20 MB without the Go toolchain.

How it fits together (`edge/builder`):
- The `builder` service still owns everything with a key: the build cache, minisign signatures, R2, download links and `/signing-key.pub`. Only the compile leaves it: it sends the spec and the target to a Worker with a shared secret and gets the raw binary back (`builder/remote.go`), then hashes, signs and stores it as before.
- The Worker refuses anything without the secret and hands each build to one of two containers, chosen by a hash of the request, so a repeat build lands where its Go cache is warm.
- Each container (`standard-2`: 1 vCPU, 6 GiB) runs the same binary in its `compiler` role, with the Go toolchain and a build cache warmed for all six targets. It has no keys and no internet access: the runtime source has no modules to download.
- A container stops 10 minutes after its last build. If the Worker can't be reached and the `builder` image still has Go, the build runs locally instead; a spec the compiler refuses is not retried.

Cost: billed only while a container runs, mostly memory (6 GiB, about $0.054 an hour after the 25 GiB-hours included); CPU is billed as it is used. A burst of builds plus the 10-minute idle stop comes to about a cent.

Setup, staging first (the Workers Paid plan, tokens and GitHub environments from [Test instances on Cloudflare Containers](#test-instances-on-cloudflare-containers) are shared):

1. **A shared secret.** Add `BUILD_EDGE_SECRET` (its own `openssl rand -hex 32`) to the GitHub environment.
2. **Deploy the Worker.** Pushing to `staging` deploys it, or run **Actions → Builds on Cloudflare → Run workflow**. The first deploy builds the compiler image (the Go toolchain plus a warmed cache, under 1 GB) and takes several minutes. The log ends with `https://openharness-builder-<environment>.<your-subdomain>.workers.dev`.
3. **Point the builder at it.** In Coolify, set `BUILDER_REMOTE_URL` to the Worker's address and `BUILD_EDGE_SECRET` to the same value, then redeploy. The builder's log shows `remote build ... ms=...` for each build.
4. **Check it.** Build a version from a harness page and download it. The first build after an idle stop also starts a container; later ones reuse it.
5. **Slim the image.** Once builds have worked for a while, set `BUILDER_TARGET=builder-slim` in Coolify and redeploy. The builder no longer has a local fallback, so builds fail while the Worker is down.

To go back, set `BUILDER_TARGET` back to `builder` (or remove it), clear `BUILDER_REMOTE_URL`, and redeploy.

## What is public

Everything in the app requires a signed-in, verified account: harnesses, the editor, test instances (`/api/preview`, `/preview/*`), the builder's catalog and validation, builds and deployments. The anonymous builder at `/build` is retired: it redirects to Harnesses, and the builder's open download endpoint (`/api/build`) answers 410. The builder and preview services have no public routes of their own; `web` forwards only what the app needs.

Public by design:
- sign-in, sign-up and account recovery pages, and `/healthz`;
- `/oidc/*`, which cloud providers fetch to trust our tokens;
- `/api/agents/heartbeat`, authenticated by a deployment token;
- `/dl/*`, 10-minute signed links (instances download their binary through one);
- `/signing-key.pub`, so anyone can verify a download.

## Signed downloads

A saved version can be built from its harness page (**Builds**). The builder caches each build by the SHA-256 of the canonical spec, target and Docker option, signs it with [minisign](https://jedisct1.github.io/minisign/) (Ed25519 over BLAKE2b-512, the prehashed format), and hands out download links that work for 10 minutes. The public key is served at `/signing-key.pub`; anyone can check a download with:

```bash
curl -fsSLO https://app.openharness.tech/signing-key.pub
```

```bash
minisign -Vm agent-linux-amd64 -p signing-key.pub
```

The signing key is made on the builder's first start. **Back it up** (it is the file `/data/openharness/signing.key` in the `builder` container, mode 0600): losing the volume means a new key, and downloads signed before then no longer verify against the published one. To keep it out of the volume, generate a seed once and put it in Coolify as `OPENHARNESS_SIGNING_KEY` (secret):

```bash
openssl rand -base64 32
```

Each environment (staging, production) should have its own key and its own `BUILDER_INTERNAL_TOKEN`. Builds are recorded per org (who built which version for which platform, with the SHA-256) and audited as `build.create`.

## Running the stack locally

```bash
docker compose -f docker-compose.yml -f docker-compose.preview.yml -f docker-compose.local.yml up --build   # http://localhost:3000
```

The local override adds a throwaway Postgres in place of Neon and [Mailpit](http://localhost:8025), which catches every email (verification links, invites). CI runs exactly this: it signs up, verifies through Mailpit, and loads the dashboard and the audit log, then checks the builder bridge and the security headers.

Without Docker, run the three services directly:

```bash
go run ./cmd/openharness --addr 127.0.0.1:7070
```

```bash
(cd services/api && PORT=8080 DATABASE_URL=postgres://… AUTH_ISSUER=http://localhost:3000 AUTH_JWKS_URL=http://127.0.0.1:3000/api/auth/jwks go run .)
```

```bash
(cd apps/web && cp .env.example .env.local && npm run db:migrate && npm run dev)   # fill in .env.local first
```

### Builder service settings

The `builder` image already sets everything it needs; `docker-compose.yml` passes these through:

| Variable | Default in image | Meaning |
|---|---|---|
| `OPENHARNESS_PUBLIC` | `1` | Public mode (see below). Set `0` only for a private, trusted deployment. |
| `OPENHARNESS_TRUST_PROXY` | `1` | Read the client IP from `X-Forwarded-For`. Correct behind Coolify's proxy. Set `0` if the container port is exposed directly. |
| `OPENHARNESS_ADDR` | `0.0.0.0:7070` | Listen address (`PORT` also works). |
| `OPENHARNESS_PUBLIC_URL` | unset | Absolute site URL used in link-preview tags (WhatsApp, Slack, X), e.g. `https://harness.example.com`. When unset, it's taken from the proxy's `X-Forwarded-Proto`/`X-Forwarded-Host`. |
| `OPENHARNESS_GA_ID` | unset | Google Analytics 4 Measurement ID (`G-…`). When set, the site loads the GA4 tag and reports step views plus a few product events; when unset, no Google script loads. See [Analytics](#analytics). |
| `OPENHARNESS_BUILD_CONCURRENCY` | `2` (`1` in compose) | Parallel binary builds. Each is CPU-bound and uses a few hundred MB of RAM. |
| `OPENHARNESS_ROLE` | `all` (compose: `builder`; the preview image: `preview`) | `builder` serves everything except test instances; `preview` serves only `/healthz`, `/api/preview` and `/preview/…`; `compiler` (edge/builder's containers) serves only `/healthz` and `POST /compile`. |
| `OPENHARNESS_REMOTE_BUILD_URL`, `OPENHARNESS_REMOTE_BUILD_SECRET` | unset (compose: `BUILDER_REMOTE_URL`, `BUILD_EDGE_SECRET`) | Send the compile step to edge/builder; falls back to local Go if the image has it. |
| `OPENHARNESS_REMOTE_BUILD_CONCURRENCY` | `4` | Parallel remote builds. |
| `OPENHARNESS_INTERNAL_TOKEN` | unset (compose: `BUILDER_INTERNAL_TOKEN`) | Bearer token for `/internal/*`, the API's build endpoints. Unset, those answer 404. The web app also refuses `/internal/*` from outside. |
| `OPENHARNESS_DATA_DIR` | user cache dir (compose: `/data/openharness`) | Cached version builds and the signing key. |
| `OPENHARNESS_SIGNING_KEY` | unset | Base64 Ed25519 seed for download signatures; unset, a key is made in the data dir. |

**Do not put model API keys in Coolify's environment.** Public mode never reads server environment variables for visitors' agents anyway.

## What public mode does

Previews run a stranger's spec on your server, so public mode applies these rules:

| Risk | Mitigation |
|---|---|
| A spec reads server secrets (`apiKeyEnv`, `${VAR}` in tool/MCP headers) and sends them to a URL the visitor chose | Server env lookups always return empty. Visitors paste their own key in the Test step; it is held in memory for that instance only. |
| Running commands on the server | The `shell` tool and stdio MCP servers are removed from previews. The visitor sees a note saying so, and the downloaded binary keeps them. |
| SSRF into Coolify's internal network or cloud metadata (`169.254.169.254`) | Every outbound connection is checked **after DNS resolution**. Loopback, private, link-local, CGNAT and multicast addresses are refused. |
| Writing files anywhere | Workspace, memory, sessions and traces are redirected to a per-preview temp dir, deleted when the preview ends. |
| Abuse and cost | Per-IP token buckets: 20 builds/h, 30 test instances/h, 120 messages/h. At most 2 test instances per visitor and 40 overall. Idle instances close after 30 min. |
| Clickjacking / MIME sniffing | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` |

On Cloudflare Containers (the Coolify deploy) each test instance has its own microVM with no secrets. On your own server they run in the separate `preview` service, with no secrets, no volume, a read-only filesystem and no capabilities, and under gVisor with `PREVIEW_RUNTIME=runsc` (see [above](#test-instances-on-your-own-server-gvisor)).

**Not covered:**
- On your own server, test instances share one `preview` process. `read_file`, `list_dir` and `write_file` are confined to each instance's temp directory. A bug in that path check could expose another visitor's instance in the same process, but not the builder, the database or other services.
- For per-visitor isolation, run each preview in its own microVM (e.g. Fly Machines or Firecracker) and keep `preview` as the router. That is Phase 4 in the plan.

## Running elsewhere

Any Docker host that runs Compose works the same way (a plain VPS, Render, Railway): route HTTPS to `web` on port 3000, mount a volume at `/data` for `builder`, and set the variables above. Serverless platforms (Vercel, Cloudflare Workers) don't fit the builder: it needs a Go toolchain at runtime, long-lived previews and multi-second builds.

## Analytics

Google Analytics 4 is opt-in. `OPENHARNESS_GA_ID` is passed to both `web` (the Next.js pages) and `builder` (the builder at `/build`):

1. In Google Analytics, go to **Admin → Create → Property**. Then **Data streams → Web**, enter your domain, and copy the **Measurement ID** (`G-…`).
2. In Coolify, add the environment variable `OPENHARNESS_GA_ID=G-…` to the resource and redeploy.
3. Open the site and check **Reports → Realtime**. Ad blockers hide some visitors, which is expected.

What gets reported:

| Event | When | Parameters |
|---|---|---|
| `page_view` | page load, and each builder step (as `/step/<id>`) | page title and location |
| `select_preset` | a preset or "Start from defaults" is chosen | `preset_id` |
| `test_start`, `test_message` | a test instance starts / a test message is sent | `provider`, `strategy` (start only) |
| `build_download`, `build_error` | a build finishes or fails | `target_os`, `target_arch`, `docker`, `size_mb` |
| `import_spec`, `export_spec`, `theme_toggle` | those actions | `theme` |

No spec contents, prompts, chat text, agent names, URLs or API keys are ever sent. Parameters are fixed values and numbers only. GA4 sets first-party cookies (`_ga`), so if you have visitors in regions that require consent (EU/UK, and India under the DPDP Act), add a consent banner or a short privacy notice.

