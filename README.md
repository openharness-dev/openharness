# OpenHarness

[![CI](https://github.com/openharness-dev/openharness/actions/workflows/ci.yml/badge.svg)](https://github.com/openharness-dev/openharness/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Build an AI agent by customizing **every component of its harness**: model, prompt, tools, skills, memory, sessions, context management, loop, sub-agents, permissions, guardrails, hooks and observability. Test it live, then download it as a **single binary that serves an OpenAI-compatible API**.

- Research behind the design: [docs/RESEARCH.md](docs/RESEARCH.md)
- Public deployment (Coolify / Docker): [docs/DEPLOY.md](docs/DEPLOY.md)
- Threat model: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)
- Product site (openharness.tech): [openharness-dev/openharness.tech](https://github.com/openharness-dev/openharness.tech)

## Run the builder locally

```bash
go run ./cmd/openharness
```

Then open http://127.0.0.1:7070. (In the full stack, opening the builder from a saved harness, `/build?harness=<id>`, autosaves the draft to your organization.) The journey:

1. Pick a preset.
2. Walk through the 14 harness components.
3. Chat with a live test instance.
4. Pick macOS, Ubuntu/Linux or Windows (and the processor), then download.
   Turn on **Include a Dockerfile** to get a zip with the native binary, Linux
   builds for x86-64 and ARM64, a multi-arch `Dockerfile`, `docker-compose.yml`
   and a README.

Building binaries requires Go 1.26+ wherever the builder runs. In local mode, test instances use the builder's own environment variables (e.g. `DEEPSEEK_API_KEY`).

Flags:
- `--addr`
- `--public` (sandboxed previews and rate limits; see DEPLOY.md)
- `--trust-proxy`
- `--max-previews`
- `--warm` (pre-fill the build cache, then exit)

## Use a downloaded agent

```bash
chmod +x ./my-agent-darwin-arm64
export DEEPSEEK_API_KEY=...       # whichever env var your spec names
./my-agent-darwin-arm64 --port 8080
```

```bash
curl localhost:8080/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"model":"my-agent","messages":[{"role":"user","content":"hi"}],"stream":true}'
```

```python
from openai import OpenAI
client = OpenAI(base_url="http://localhost:8080/v1", api_key="unused-unless-auth-enabled")
print(client.chat.completions.create(model="my-agent", messages=[{"role": "user", "content": "hi"}]).choices[0].message.content)
```

Endpoints:
- `POST /v1/chat/completions` (streaming, `tools` passthrough, `stream_options.include_usage`)
- `GET /v1/models`
- `GET /v1/harness` (the running spec, secrets stripped)
- `GET /healthz` (liveness)
- `GET /readyz` (readiness: 503 with the failing checks while the model key or endpoint keys are missing, secrets haven't loaded, or the agent is shutting down)

Binary flags:
- `--spec file.json` (override the embedded spec)
- `--host`, `--port` (or `PORT`)
- `--secrets aws-sm:<ARN>` or `--secrets file:<path.json>` (or `OPENHARNESS_SECRETS`); see below
- `--print-spec`, `--check`, `--healthcheck`, `--version`

### Running an agent in production

- **Secrets:** `--secrets` loads a JSON object of env-var names to values, for example `{"DEEPSEEK_API_KEY": "sk-…"}`.
  - The values take precedence over the process environment wherever the spec names an env var.
  - The source is re-read every 5 minutes, so rotated keys apply without a restart.
  - `aws-sm:` reads AWS Secrets Manager with the EC2 instance role (IMDSv2). Outside EC2 it uses the standard `AWS_*` variables.
- **Hashed endpoint keys:** with `authMode: bearer`, an entry in the keys variable can be `sha256:<hex>`. The agent then stores only the key's SHA-256, never the key itself.
- **Heartbeats:** if `OPENHARNESS_HEARTBEAT_URL` and `OPENHARNESS_DEPLOYMENT_TOKEN` are set (in the environment or the secret), the agent POSTs to that URL at start and then every 60 seconds. Each heartbeat carries aggregate counters only: requests, errors, tokens and a latency histogram. Prompts, completions and user identifiers are never sent.
- **Shutdown:** on SIGTERM, `/readyz` starts failing at once. The agent waits `OPENHARNESS_DRAIN_SECONDS` (default 0, at most 60) so a load balancer can notice, then finishes in-flight requests.

With the Docker bundle, unzip it and run `docker compose up --build`. API keys are passed in from your environment, never baked into the image, and memory and sessions persist in a named volume. Agents that run shell commands get a Debian image with the needed packages; everything else uses distroless.

On macOS, a downloaded binary may need `xattr -d com.apple.quarantine ./my-agent-*` before it will run.

## Layout

| Path | What |
|---|---|
| `spec/` | HarnessSpec schema, validation, component catalog, presets |
| `runtime/` | Engine: agent loop, model adapters (OpenAI-compatible, Anthropic), tools, MCP client, memory, sessions, compaction, guardrails, hooks, permissions, network sandbox, OpenAI server |
| `cmd/harness/` | The agent binary (spec embedded at build time via `-ldflags`) |
| `builder/` | Cross-compiles a spec into a binary from the embedded runtime source |
| `cmd/openharness/` | The builder web server (local and public mode) |
| `web/` | Builder UI: plain HTML/CSS/JS, embedded into the server binary |
| `apps/web/` | Next.js app (app.openharness.tech): accounts (Better Auth: email, GitHub/Google, 2FA, passkeys), orgs, invites, roles, audit log; proxies `/build` to the builder. Drizzle schema and migrations |
| `brand/` | Logos (dark and light tiles, transparent mark) and `build.py`, which generates every favicon, app icon and the link-preview mark |
| `services/worker/` | Deploy worker (own module): runs queued deploy jobs with the Pulumi Automation API against customers' AWS accounts |
| `services/api/` | Go control-plane API (own module): verifies the web app's short-lived tokens, deny-by-default role checks, saved harnesses (drafts, versions, environments) behind row-level security |

```bash
go test ./...              # unit tests
python3 qa/ci_smoke.py     # end-to-end: real agent binary + QA fixtures (36 checks)
```

CI (`.github/workflows/ci.yml`) runs on every push and pull request:
- **Lint & unit tests:** gofmt, vet, race-enabled tests, UI/QA syntax, and a check that the QA set is regenerated.
- **Cross-compile:** both binaries for all six targets.
- **End-to-end:** `qa/ci_smoke.py`.
- **Web:** lint, typecheck, migration drift check, production build, `npm audit`.
- **API:** migrations applied twice against Postgres, then vet and race tests including a real-database test.
- **Stack:** the full Compose stack with a throwaway Postgres and Mailpit: signs up, verifies by email, loads the dashboard and the audit log (through the Go API), and checks the `/build` bridge and the CSP.
- **Docker:** builds the production image and runs it in public mode. Then, through the live API, it exports a distroless agent bundle and a Debian one, builds both images, and checks they come up healthy and serve `/v1/models`.

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md): it covers setup, the checks CI runs and how pull requests are reviewed. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

Found a security problem? Please report it privately; see [SECURITY.md](SECURITY.md).

Notable changes are listed in the [changelog](CHANGELOG.md).

## License

OpenHarness is licensed under the [Apache License 2.0](LICENSE). Agent binaries built with OpenHarness include its runtime and are covered by the same license. If you redistribute one, include the [LICENSE](LICENSE) and [NOTICE](NOTICE). Your agent spec stays yours.
