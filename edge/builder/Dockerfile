# syntax=docker/dockerfile:1
# The compiler image for Cloudflare Containers. Built by wrangler with the
# repository root as context (wrangler.jsonc: build_context "../..").
# The usual binary in its "compiler" role, plus the Go toolchain and a build
# cache warmed for all six targets, so a build takes seconds, not a minute.
# Alpine keeps the toolchain image about a third the size of Debian's;
# builds are pure Go (CGO off), so the base doesn't show in the output.
# Containers run linux/amd64.

FROM --platform=linux/amd64 golang:1.26-alpine AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/openharness ./cmd/openharness

FROM --platform=linux/amd64 golang:1.26-alpine
ENV GOTOOLCHAIN=local \
    GOPROXY=off \
    XDG_CACHE_HOME=/home/app/.cache \
    GOCACHE=/home/app/.cache/go-build \
    OPENHARNESS_ADDR=0.0.0.0:7070 \
    OPENHARNESS_ROLE=compiler \
    OPENHARNESS_BUILD_CONCURRENCY=1
RUN adduser -D -u 10001 app
COPY --from=build /out/openharness /usr/local/bin/openharness
USER app
RUN openharness --warm
EXPOSE 7070
ENTRYPOINT ["/usr/local/bin/openharness"]
