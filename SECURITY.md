# Security policy

OpenHarness builds and runs AI agents, and the hosted app runs visitors' agents on shared servers. Security reports are very welcome.

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub: **[Report a vulnerability](https://github.com/openharness-dev/openharness/security/advisories/new)** (the repository's Security tab → *Report a vulnerability*). Only the maintainers can see the report.

Please include:
- what is affected (component, endpoint, version or commit);
- steps to reproduce, or a proof of concept;
- the impact as you understand it.

What to expect:
- an acknowledgement within **3 working days**;
- an assessment, and a plan or questions, within **10 working days**;
- a fix and a published advisory once it is ready. We credit reporters who want to be named.

Please give us a reasonable time to fix the problem before you disclose it publicly. 90 days is the default, and we'll agree on a date with you.

## Supported versions

| Version | Supported |
|---|---|
| `main` and the hosted app (app.openharness.tech) | ✅ |
| Agent binaries built from a supported version | ✅ Rebuild after a security release |
| Older commits and forks | ❌ |

## Scope

In scope:
- **The agent runtime** (`runtime/`, `spec/`, `cmd/harness/`), including binaries built by OpenHarness.
- **The builder** (`builder/`, `cmd/openharness/`, `web/`), especially **public mode**: secrets leaking to a visitor's spec, SSRF, escaping a test instance, and signed-download forgery.
- **The web app** (`apps/web/`) and **control-plane API** (`services/api/`): authentication, cross-org access (row-level security), privilege escalation within an org, CSRF, XSS.
- **The deployment configuration** in this repository (`Dockerfile`, `docker-compose.yml`).

Out of scope:
- Vulnerabilities in a harness *you* configured to be unsafe, such as a shell tool with no permission rules, or a guardrail you turned off.
- Denial of service through sheer volume, and findings from automated scanners without a demonstrated impact.
- Social engineering, or physical attacks on maintainers or infrastructure.

## Testing against the hosted app

Test only with accounts and organizations you own. Don't access other people's data, degrade the service for others, or run automated scanning at volume. For anything heavier, run your own copy: the whole stack starts with one `docker compose` command (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## How OpenHarness is secured

The [threat model](docs/THREAT_MODEL.md) lists the trust boundaries, the risks we considered and the mitigations in place, including known gaps.
