import type { NextConfig } from "next";

// The pre-Next.js builder (Go, cmd/openharness) keeps serving the agent
// builder until its React port lands in Phase 1. Next.js is the front door:
// `/build` and every path Next.js does not handle itself fall through to it.
// Rewrites are fixed at build time, so the default is the compose service name.
const builder = process.env.BUILDER_INTERNAL_URL ?? "http://builder:7070";
// Test instances are not rewritten here: src/lib/preview-proxy.ts forwards
// them at request time, so PREVIEW_INTERNAL_URL can change without a rebuild.

// The control-plane API: two of its routes are public through this front
// door: the OIDC documents cloud providers fetch to trust our tokens, and
// deployed agents' heartbeats.
const apiUrl = process.env.API_INTERNAL_URL ?? "http://api:8080";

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
  },
  // Carbon's Sass: its own deprecation warnings are not ours to fix.
  sassOptions: { quietDeps: true, silenceDeprecations: ["import", "global-builtin"] },
  experimental: {
    // Proxied builder requests include multi-second builds and long streamed
    // chats; the default 30 s would cut them off.
    proxyTimeout: 600_000,
  },
  // Cloud connections moved to their own section. A config redirect is a
  // real 308 (a redirect() in a page under a loading boundary streams a 200
  // with a client-side redirect instead).
  async redirects() {
    return [{ source: "/deployments/connections", destination: "/cloud-accounts", permanent: true }];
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
