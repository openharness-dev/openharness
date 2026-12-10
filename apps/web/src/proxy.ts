import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { withClientIp } from "@/lib/client-ip";

// Runs on every request except static files and /healthz (see the matcher):
//  1. Production only: the app lives on one origin, SITE_URL
//     (app.openharness.tech), because sign-in cookies, passkeys and API tokens
//     are tied to it. Pages on any other domain pointed at this service
//     redirect there, same path (not /api/*, which services call internally). (The product site, openharness.tech, is a separate
//     repo and deployment.)
//  2. Pages Next.js renders get a strict per-request nonce CSP. The legacy
//     builder's paths and the API pass through untouched: the builder sends
//     its own headers and has inline scripts that predate this policy.

const BUILDER_OR_API = /^\/(?:build|api|preview|dl|oidc)(?:\/|$)|^\/(?:app\.js|styles\.css|apple-touch-icon\.png|icon-512\.png|signing-key\.pub)$/;

// The builder's service-to-service endpoints (the API asks it for builds with
// a shared token). The fallback rewrite would otherwise expose them here.
const INTERNAL = /^\/internal(?:\/|$)/i;
function isInternal(pathname: string): boolean {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return true; // malformed escapes: refuse rather than guess
  }
  return INTERNAL.test(p.replace(/\/{2,}/g, "/"));
}

function toCanonicalHost(request: NextRequest): NextResponse | undefined {
  if (process.env.NODE_ENV !== "production" || !process.env.SITE_URL) return;
  // API endpoints never redirect: other services call them over the private
  // network by service name (the Go API fetches /api/auth/jwks from
  // web:3000), and they have their own origin and token checks.
  if (request.nextUrl.pathname.startsWith("/api/")) return;
  const app = new URL(process.env.SITE_URL);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host || host === app.host) return;
  const { pathname, search } = request.nextUrl;
  return NextResponse.redirect(new URL(pathname + search, app), 308);
}

// Builder and test-instance endpoints need a signed-in user; everything the
// app renders already does (src/lib/session.ts). The only public routes are
// sign-in and account pages, health checks, the OIDC documents cloud
// providers fetch, agent heartbeats (deployment tokens), signed download
// links and the download-signing public key.
const NEEDS_SESSION = /^\/(?:api\/(?:preview|catalog|validate)(?:\/|$)|preview\/)/;

async function gate(request: NextRequest): Promise<NextResponse | undefined> {
  const { pathname } = request.nextUrl;
  // The anonymous builder is retired: harnesses are edited in the app.
  if (pathname === "/build" || pathname.startsWith("/build/")) {
    return NextResponse.redirect(new URL("/harnesses", request.url), 308);
  }
  // Downloads go through saved harnesses (signed, recorded, counted).
  if (pathname === "/api/build") {
    return NextResponse.json(
      { error: { message: "Build and download from a saved harness in the app.", type: "gone" } },
      { status: 410 },
    );
  }
  if (!NEEDS_SESSION.test(pathname)) return;
  const session = await auth()
    .api.getSession({ headers: request.headers })
    .catch(() => null);
  if (!session) {
    return NextResponse.json({ error: { message: "Sign in to use this.", type: "unauthenticated" } }, { status: 401 });
  }
}

export async function proxy(request: NextRequest) {
  if (isInternal(request.nextUrl.pathname)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const routed = toCanonicalHost(request);
  if (routed) return routed;
  const gated = await gate(request);
  if (gated) return gated;
  // Auth rate limits, the audit log and the builder's and preview's limits
  // key on the caller's address; see src/lib/client-ip.ts.
  const requestHeaders = withClientIp(request.headers);
  if (BUILDER_OR_API.test(request.nextUrl.pathname)) return NextResponse.next({ request: { headers: requestHeaders } });

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const ga = "https://*.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Dev only: the Next.js dev overlay injects inline styles, and a nonce in
    // the list would make browsers ignore 'unsafe-inline'.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // style="" attributes only (Radix positions popovers and menus, and the
    // sidebar sets its width, inline). They can't run script; <style> and
    // <script> elements still need the nonce.
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' blob: data: ${ga}`,
    "font-src 'self'",
    `connect-src 'self' ${ga}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Cloudflare Turnstile (bot check on sign-up and sign-in) runs in a frame.
    "frame-src https://challenges.cloudflare.com",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(requestHeaders.get("x-request-id") ?? "")) {
    requestHeaders.set("x-request-id", crypto.randomUUID());
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon\\.ico|apple-icon\\.png|icon\\.svg|og\\.png|healthz).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
