# syntax=docker/dockerfile:1
# Deploy worker: runs Pulumi (Automation API) against customers' clouds.
# Build context: the repo root (the module replaces `openharness` with ../..
# to share internal/objstore).
FROM golang:1.27-bookworm AS build
WORKDIR /src
COPY go.mod ./
COPY internal/objstore ./internal/objstore
COPY services/worker/go.mod services/worker/go.sum ./services/worker/
RUN cd services/worker && go mod download
COPY services/worker ./services/worker
RUN cd services/worker && go test -count=1 ./... \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/worker .

FROM debian:bookworm-slim
# Pinned Pulumi CLI (matches the Go SDK in go.mod) and AWS provider plugin.
ARG PULUMI_VERSION=3.278.0
ARG PULUMI_AWS_VERSION=7.54.0
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
 && curl -fsSL -o /usr/share/keyrings/pgdg.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && echo "deb [signed-by=/usr/share/keyrings/pgdg.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update && apt-get install -y --no-install-recommends postgresql-client-18 \
 && rm -rf /var/lib/apt/lists/* \
 && arch="$(dpkg --print-architecture)" \
 && case "$arch" in \
      amd64) p=x64;   sum=bc1b25c6ae82793ba1f0b890b2a6c0d380652694e42e8a2556736071eda9f583 ;; \
      arm64) p=arm64; sum=35de8596e629caf1556ac7560cdbd5b09a07a096dda0e0dd035d09bb5a3287cb ;; \
      *) echo "unsupported architecture $arch" >&2; exit 1 ;; \
    esac \
 && curl -fsSL -o /tmp/pulumi.tgz "https://get.pulumi.com/releases/sdk/pulumi-v${PULUMI_VERSION}-linux-${p}.tar.gz" \
 && echo "${sum}  /tmp/pulumi.tgz" | sha256sum -c - \
 && tar -xzf /tmp/pulumi.tgz -C /usr/local/lib \
 && ln -s /usr/local/lib/pulumi/pulumi /usr/local/bin/pulumi \
 && rm /tmp/pulumi.tgz \
 && useradd --create-home --uid 10002 worker \
 && mkdir -p /data && chown worker /data

USER worker
ENV PULUMI_HOME=/home/worker/.pulumi \
    PULUMI_SKIP_UPDATE_CHECK=true \
    PULUMI_BACKEND_URL=file:///data/pulumi \
    PG_DUMP=/usr/lib/postgresql/18/bin/pg_dump
RUN pulumi plugin install resource aws "v${PULUMI_AWS_VERSION}"

COPY --from=build /out/worker /usr/local/bin/worker
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["/usr/local/bin/worker", "--healthcheck"]
ENTRYPOINT ["/usr/local/bin/worker"]
