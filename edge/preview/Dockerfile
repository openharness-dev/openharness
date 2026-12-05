# syntax=docker/dockerfile:1
# The test-instance image for Cloudflare Containers. Built by wrangler with
# the repository root as context (wrangler.jsonc: build_context "../..").
# Same binary and base as the root Dockerfile's `preview` stage; Containers
# run linux/amd64.

FROM --platform=linux/amd64 golang:1.26-bookworm AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o /out/openharness ./cmd/openharness

FROM --platform=linux/amd64 gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/openharness /usr/local/bin/openharness
ENV OPENHARNESS_ADDR=0.0.0.0:7070 \
    OPENHARNESS_PUBLIC=1 \
    OPENHARNESS_TRUST_PROXY=1 \
    OPENHARNESS_ROLE=preview \
    OPENHARNESS_PREVIEW_EDGE=1
USER nonroot
EXPOSE 7070
ENTRYPOINT ["/usr/local/bin/openharness"]
