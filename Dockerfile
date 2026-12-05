# syntax=docker/dockerfile:1

# ---- build the builder ----------------------------------------------------
FROM golang:1.26-bookworm AS build
WORKDIR /src
COPY . .
# -short skips the test that compiles three full binaries (slow, memory-hungry).
RUN go test -short ./... \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/openharness ./cmd/openharness

# ---- preview image ----------------------------------------------------------
# Test instances (the "Test" step) run visitors' agents. They get their own
# service built from this stage: the same binary in its previews-only role,
# on a distroless base (no shell, no package manager, no Go toolchain),
# with no secrets and no volume. docker-compose.yml runs it under gVisor
# when PREVIEW_RUNTIME=runsc.
FROM gcr.io/distroless/static-debian12:nonroot AS preview
COPY --from=build /out/openharness /usr/local/bin/openharness
ENV OPENHARNESS_ADDR=0.0.0.0:7070 \
    OPENHARNESS_PUBLIC=1 \
    OPENHARNESS_TRUST_PROXY=1 \
    OPENHARNESS_ROLE=preview
USER nonroot
EXPOSE 7070
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/usr/local/bin/openharness", "--healthcheck"]
ENTRYPOINT ["/usr/local/bin/openharness"]

# ---- slim builder image -----------------------------------------------------
# For remote builds (OPENHARNESS_REMOTE_BUILD_URL, edge/builder on Cloudflare
# Containers): the compile runs there, so this image keeps only the binary
# that signs, caches and serves builds. No Go toolchain, so no local
# fallback either. docker-compose.yml picks it with BUILDER_TARGET=builder-slim.
# Same user id as the full image, so the existing /data volume stays writable.
FROM gcr.io/distroless/static-debian12:nonroot AS builder-slim
COPY --from=build /out/openharness /usr/local/bin/openharness
ENV OPENHARNESS_ADDR=0.0.0.0:7070 \
    OPENHARNESS_PUBLIC=1 \
    OPENHARNESS_TRUST_PROXY=1 \
    OPENHARNESS_ROLE=builder
USER 10001:10001
EXPOSE 7070
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/usr/local/bin/openharness", "--healthcheck"]
ENTRYPOINT ["/usr/local/bin/openharness"]

# ---- runtime image ----------------------------------------------------------
# The Go toolchain stays in this image on purpose: every download is a
# fresh cross-compile of the agent runtime with the user's spec embedded.
# It stays the last stage, so it is what a plain `docker build .` produces.
FROM golang:1.26-bookworm AS builder

ENV GOTOOLCHAIN=local \
    GOPROXY=off \
    XDG_CACHE_HOME=/data/cache \
    GOCACHE=/data/cache/go-build \
    OPENHARNESS_ADDR=0.0.0.0:7070 \
    OPENHARNESS_PUBLIC=1 \
    OPENHARNESS_TRUST_PROXY=1

RUN useradd --create-home --uid 10001 app \
 && mkdir -p /data/cache \
 && chown -R app /data

COPY --from=build /out/openharness /usr/local/bin/openharness
USER app

# Fill the build cache for all six targets so the first downloads after a
# deploy take ~1s instead of ~6s. A fresh named volume mounted at /data is
# seeded with this content by Docker.
RUN openharness --warm

EXPOSE 7070
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:7070/healthz || exit 1

CMD ["openharness"]
