import type { NextConfig } from "next";

// The pre-Next.js builder (Go, cmd/openharness) keeps serving the agent
// builder until its React port lands in Phase 1. Next.js is the front door:
// `/build` and every path Next.js does not handle itself fall through to it.
// Rewrites are fixed at build time, so the default is the compose service name.
const builder = process.env.BUILDER_INTERNAL_URL ?? "http://builder:7070";
// Test instances run in their own sandboxed service (compose: preview). In
// local development without Docker, one builder process serves both, so an
// explicit BUILDER_INTERNAL_URL stands in for it.
// The control-plane API: two of its routes are public through this front
// door: the OIDC documents cloud providers fetch to trust our tokens, and
// deployed agents' heartbeats.
const apiUrl = process.env.API_INTERNAL_URL ?? "http://api:8080";
const preview =
  process.env.PREVIEW_INTERNAL_URL ?? (process.env.BUILDER_INTERNAL_URL ? builder : "http://preview:7070");

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Coolify's proxy and Cloudflare compress; compressing here would buffer
  // the builder's streamed chat responses (server-sent events).
  compress: false,
  // Pages render per request so each gets a fresh CSP nonce (see src/proxy.ts).
  cacheComponents: false,
  turbopack: {
    // The repo root has other lockfiles (Go, QA); this app is its own workspace.
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: {
    // Proxied builder requests include multi-second builds and long streamed
    // chats; the default 30 s would cut them off.
    proxyTimeout: 600_000,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    return {
      beforeFiles: [
        // Builder endpoints the app uses (src/proxy.ts requires a session for
        // the API ones). Downloads are signed capability links; the public
        // key lets anyone verify them.
        { source: "/api/catalog", destination: `${builder}/api/catalog` },
        { source: "/api/validate", destination: `${builder}/api/validate` },
        { source: "/dl/:path*", destination: `${builder}/dl/:path*` },
        { source: "/signing-key.pub", destination: `${builder}/signing-key.pub` },
        { source: "/api/preview", destination: `${preview}/api/preview` },
        { source: "/preview/:path*", destination: `${preview}/preview/:path*` },
        { source: "/oidc/:path*", destination: `${apiUrl}/oidc/:path*` },
        { source: "/api/agents/heartbeat", destination: `${apiUrl}/v1/agents/heartbeat` },
      ],
      // No catch-all to the builder: its anonymous UI and open build
      // endpoint are not reachable from outside.
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
