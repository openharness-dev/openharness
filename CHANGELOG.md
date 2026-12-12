# Changelog

Notable changes to OpenHarness. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions will follow [Semantic Versioning](https://semver.org/) from the first tagged release. Until then, changes are grouped by roadmap phase.

## [Unreleased]

### Changed
- **Fewer trips to the database per request.** The API opens each tenant transaction, sets the organization and switches to the tenant role in one message instead of three; the web app signs one API token per page instead of one per API call, and keeps the session in a signed cookie for 5 minutes (a session revoked elsewhere stops working within that time).
- **Deployments are created on the Deployments page.** **New deployment** (`/deployments/new`) picks the harness, environment, version, cloud account, region and server size, and points the environment at the chosen version if needed. The harness page and the editor's last step link there with the harness preselected. A failed deployment says what went wrong in words (a missing cloud permission names the denied action and resource), at which step, with the provider's error and what to do; the list shows the reason too and refreshes while deployments change. A verified cloud account can download the latest CloudFormation template to update its stack.

### Fixed
- **AWS deploys failed with `UnauthorizedOperation` on `network-interface/*`.** The deployer role required a tag on the network interface RunInstances creates, which carries none. Existing accounts need their stack updated with the latest template.

- **shadcn/ui, in black and white with square corners.** The web app's components are shadcn/ui (Radix primitives, the Lyra style) on Tailwind CSS v4, replacing IBM Carbon: a sidebar that collapses to a rail of icons (never opening on hover), cards for every section, IBM Plex type (as on openharness.tech), Phosphor icons, and a black-and-white theme with a pitch-black dark mode. Conventions in docs/UI.md.
- **Edit a cloud connection.** Rename it or change its default region from the Cloud accounts card; after a region change the existing role is checked there at once (no new stack). When AWS refuses a region (for example an organization policy that allows only some regions), the card points to this.
- **Dependencies:** Go 1.27 and Node 26 in the images and CI, `@types/node` 26, Tailwind 4.3.5, current major versions of the GitHub Actions used, and `esbuild` 0.18 (pulled in by drizzle-kit's loader, flagged by Dependabot) overridden to 0.25.
- **Loading, errors and confirmations.** Every page shows a skeleton while it loads, and the sidebar marks the link you clicked until it arrives. A page that fails keeps the sidebar and offers Try again; missing harnesses and deployments get a proper 404. Browser pop-ups (`alert`, `confirm`, `prompt`) are replaced by in-page dialogs, with type-the-name confirmation for deleting a harness or removing a deployment, and new confirmations for removing a passkey, turning off two-factor and signing out other devices. Buttons show progress, can't double-submit, and stay disabled through redirects; successes are confirmed and errors stay on the page.
- **The editor keeps your work.** Following a link out of the editor saves pending edits first (and asks if saving is failing). Builds, test-instance starts and chat replies keep going when you switch steps; a build poll stops when you leave. If the spec checker is unreachable the editor says so and retries instead of showing "Checking…" forever, and Build isn't blocked by it. Removing a list item (tool, sub-agent, rule) can be undone.
- **Sidebar navigation and a new overview.** Every section is in a sidebar on the left (on phones, behind a menu button), with the organization switcher, your account, the theme switch and Sign out. Cloud connections have their own section, **Cloud accounts** (`/cloud-accounts`; the old address redirects). The overview shows counts, a setup checklist, and recent harnesses, deployments, cloud accounts and activity.
- **The server no longer runs test instances.** The `preview` service left `docker-compose.yml` (the Coolify deploy); test instances run on Cloudflare Containers, and the Test step says they are unavailable if `PREVIEW_INTERNAL_URL` isn't set. To run them on your own server, add `docker-compose.preview.yml`, which the local setup and CI include.
- **Deploys use prebuilt images.** GitHub Actions builds the images, pushes them to ghcr.io and starts the Coolify deploy, so the server only pulls and restarts instead of compiling everything (deploys drop from about 11 minutes of server work to a pull). `docker-compose.local.yml` still builds from source. Setup in docs/DEPLOY.md, "Prebuilt images".
- **The database can sleep between deploys.** The deploy worker used to poll Postgres every 2 seconds, which kept Neon's compute running around the clock (and would use up the free plan's hours in about 17 days). It now runs its job queue only while there is work: the API wakes it after queuing a job, and it stops 2 minutes after the queue empties.
- Test instances on Cloudflare Containers stop an hour after they start, however busy, as well as after 30 idle minutes.
- The web app forwards test-instance traffic when a request arrives instead of through a rewrite fixed at build time, so `PREVIEW_INTERNAL_URL` takes effect on redeploy. It no longer passes session cookies on to the test-instance service.
- **Light/dark switch** in the app. It follows the system setting until you choose, then remembers your choice.
- **Everything requires an account.** The anonymous builder at `/build` is retired and redirects to Harnesses. The builder's open download endpoint is closed (410). Test instances and builder endpoints need a session. The public routes are listed in docs/DEPLOY.md.

### Fixed
- Creating or revoking an endpoint key no longer replaces the deployment's server (which would have changed its address and lost its data).
- Builds that take longer than a couple of minutes no longer fail when the connection drops: they finish in the background and the page waits for them.
- The deploy worker now creates the folder for its deployment state; without it, the first deploy on a new server failed.

### Added
- **Builds on Cloudflare Containers (optional).** The compile step of binary builds can run in a small pool of Cloudflare containers (`edge/builder`) instead of on the server. Signing, the build cache, R2 and downloads stay in the `builder` service, which can then switch to a ~20 MB image without the Go toolchain (`BUILDER_TARGET=builder-slim`). Setup in docs/DEPLOY.md.
- **Test instances on Cloudflare Containers (optional):** each test instance runs in its own container behind a Worker (`edge/preview`), with the preview limits applied per user. Set `PREVIEW_INTERNAL_URL` and `PREVIEW_EDGE_SECRET` to switch; clear them to go back to the `preview` service. Deployed by a GitHub Actions workflow.
- **Cloudflare in front of the app (optional):** with `EDGE_SECRET` set, rate limits, sessions and the audit log use visitors' real addresses behind Cloudflare's proxy.
- **Cloudflare R2 (optional):** finished builds are stored and downloaded from R2; deployment state is copied there after every change and restored if the worker's disk is lost; the database is backed up there nightly and kept 30 days.
- **Download quota:** an organization can download binaries for at most `MAX_DOWNLOADABLE_HARNESSES` harnesses (default 1). More builds of the same harness are always allowed.
  - The editor's Build step now builds the saved draft through the API: signed, listed in the harness's build history, audited and counted.
- **Several cloud accounts per organization**, including more than one connection to the same AWS account; each environment can deploy to a different account.
- **Deploy worker:**
  - creates deployments in customers' AWS accounts with Pulumi: two Secrets Manager secrets, a scoped instance role, a security group, and an IMDSv2-only instance;
  - the instance runs the signed agent behind Caddy with Let's Encrypt;
  - DNS on Cloudflare, or `<ip>.sslip.io` before the move;
  - health wait, key sync, Retry of the failed step, and removal.
- **Deploy console:** the page follows progress live, shows where to put model keys, and offers Retry.
- **Runtime:** `--secrets` takes several sources.
- **Cloud connections and deployments (control plane):**
  - an OIDC issuer (`/oidc`, RS256 with RSA-3072) and a CloudFormation template for connecting an AWS account with no shared keys, plus verification through STS;
  - deployments of an environment's version, with an event timeline and endpoint API keys stored hashed and shown once;
  - deploy jobs queued in River in the same transaction;
  - agent heartbeats summed into daily usage with p95;
  - Deployments and Cloud connections pages, and a Deploy panel on each harness.
- **Agent runtime, ready for deployment:**
  - `--secrets aws-sm:<ARN>|file:<path>` loads key values from AWS Secrets Manager (instance role, SigV4, no SDK) or a file, refreshed every 5 minutes;
  - endpoint keys can be stored as `sha256:` hashes;
  - `/readyz` readiness checks;
  - heartbeats with aggregate counters only;
  - draining on SIGTERM.
- **Test instances in a sandbox:** the editor's Test step runs in its own `preview` service, optionally under gVisor (`PREVIEW_RUNTIME=runsc`). The service has no secrets or volume, a read-only filesystem and no capabilities, and the builder refuses test instances.
- **Signed downloads:** saved versions build into cached, minisign-signed binaries with 10-minute download links. Every build is recorded per organization and audited. The public key is at `/signing-key.pub`.
- **The editor in the web app:** all builder steps, the Test step and Build & download, with autosave, conflict handling and server-side validation.
- **Saved harnesses:** drafts, immutable versions with SHA-256 checksums, diffs, restore, and dev/staging/production environments.
- **Accounts and organizations:**
  - email and password with verification, GitHub and Google sign-in, TOTP two-factor and passkeys;
  - organizations with invites and roles (owner, admin, developer, viewer, billing);
  - an append-only audit log;
  - Postgres row-level security behind a Go control-plane API.
- **The deployable stack:** Next.js front door, Go API, Drizzle migrations, Docker Compose for Coolify, and a CI job that runs the whole stack.
- **The builder:** export for macOS, Linux or Windows (x86-64 and ARM64), optionally as a Docker bundle; public mode with sandboxed previews and rate limits; link previews; opt-in Google Analytics 4.
- **The runtime:** a single binary serving an OpenAI-compatible API. It includes the agent loop, model adapters (OpenAI-compatible, Anthropic), tools, MCP, memory, sessions, context compaction, sub-agents, permissions, guardrails, hooks and observability.
- QA test set, fixtures and an end-to-end smoke test.
- Open-source project files: Apache-2.0 license, NOTICE, contributing guide, code of conduct, security policy, issue and pull request templates, and Dependabot.

[Unreleased]: https://github.com/openharness-dev/openharness/commits/main
