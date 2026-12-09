# Contributing to OpenHarness

Thanks for helping. Bug reports, fixes, docs and new harness components are all welcome.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). **Don't report security problems in public issues.** See [SECURITY.md](SECURITY.md).

## Ways to help

- **Report a bug or ask for a feature:** [open an issue](https://github.com/openharness-dev/openharness/issues/new/choose). Search first; add to an existing issue rather than opening a duplicate.
- **Fix something:** issues labeled `good first issue` or `help wanted` are a good start. For larger changes (a new component, a new model adapter, a schema change), open an issue first so we can agree on the approach before you write it.
- **Improve the docs:** the README and everything under [`docs/`](docs/).

## How the repo is laid out

The README's [Layout](README.md#layout) table lists every directory. In short:

| Part | Language | Where |
|---|---|---|
| Agent runtime and spec | Go (standard library only) | `runtime/`, `spec/`, `cmd/harness/` |
| Builder (cross-compiles agents, test instances, signed downloads) | Go | `builder/`, `cmd/openharness/`, `web/` |
| Control-plane API | Go (own module) | `services/api/` |
| Web app (accounts, orgs, saved harnesses, editor) | Next.js, TypeScript | `apps/web/` |

The product site (openharness.tech) lives in its own repo: [openharness-dev/openharness.tech](https://github.com/openharness-dev/openharness.tech).

## Development setup

You need:
- **Go 1.26+**.
- **Node.js 22+** for `apps/web`.
- **Python 3** for the QA fixtures.
- **Postgres 16+**, or Docker for the whole stack.

The builder on its own is the fastest way in:

```bash
go run ./cmd/openharness
```

Then open http://127.0.0.1:7070.

For the full stack (web app, API, builder, test instances, Postgres, Mailpit):

```bash
docker compose -f docker-compose.yml -f docker-compose.preview.yml -f docker-compose.local.yml up --build
```

Then open http://localhost:3000. Emails (verification, invites) land in Mailpit at http://localhost:8025. To run the services without Docker, see [Running the stack locally](docs/DEPLOY.md#running-the-stack-locally).

## Before you open a pull request

CI runs all of this, and it's faster to catch problems locally.

Go (repo root):

```bash
gofmt -l .
```

```bash
go vet ./... && go test -race -count=1 ./...
```

`gofmt -l .` must print nothing. Add `-short` to the test command to skip the slow test that compiles three real binaries.

End-to-end with the real runtime against the mock fixtures (~10 s):

```bash
python3 qa/ci_smoke.py
```

The builder UI has no build step; check its syntax:

```bash
node --check web/app.js
```

If you changed `qa/generate.py`, regenerate the QA set and commit `qa/TEST_CASES.md` and `qa/test-cases.csv`:

```bash
python3 qa/generate.py
```

Control-plane API (against a migrated Postgres):

```bash
cd services/api && TEST_DATABASE_URL=postgres://… go test -race -count=1 ./...
```

Web app:

```bash
cd apps/web && npm ci && npm run lint && npm run typecheck && npm run build
```

If you changed `apps/web/src/db/schema.ts`, generate a migration and commit it. CI fails on schema drift.

```bash
cd apps/web && npm run db:generate
```

If you changed the spec (`spec/`), regenerate the TypeScript types the editor uses. CI checks they are current.

```bash
cd services/api && go run ./cmd/spectypes > ../../apps/web/src/lib/spec.generated.ts
```

## Pull requests

- Keep each pull request to one change. Small ones get reviewed faster.
- Write a clear description: what changed, why, and how you tested it. The template has prompts.
- Add or update tests with the change. A user-visible feature also gets a QA case in `qa/generate.py`.
- Update the docs in the same pull request when behavior, configuration or a deploy step changes.
- **Database migrations** are append-only: never edit a committed one. Every new tenant table needs row-level security, the `openharness_tenant` grants and composite `(id, org_id)` foreign keys. See [THREAT_MODEL.md](docs/THREAT_MODEL.md) (I7).
- **Never commit secrets.** Saved specs refer to keys by environment variable name (`apiKeyEnv`, `${VAR}`) and must never hold them inline.
- CI must pass before merge. A maintainer reviews and merges; they may squash commits.

### Commit messages

Use a short summary line in the imperative ("Add Anthropic prompt caching", not "Added…"), a blank line, then the why. Reference issues with `Fixes #123`.

## License of contributions

OpenHarness is licensed under the [Apache License 2.0](LICENSE). Under section 5 of that license, anything you submit for inclusion is licensed under the same terms, with no extra agreement to sign. Only submit work you have the right to license this way.
