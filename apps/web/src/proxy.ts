import { NextResponse, type NextRequest } from "next/server";

// Strict, per-request nonce CSP for pages Next.js renders. Paths served by
// the legacy builder are excluded (see `config.matcher`): it sends its own
// headers and has inline scripts that predate this policy.
export function proxy(request: NextRequest) {
  // Accounts live on one origin (cookies, passkeys and token issuers are tied
  // to it), so pages on any other domain pointed at this app redirect there.
  const site = process.env.SITE_URL;
  if (site && process.env.NODE_ENV === "production") {
    const canonical = new URL(site);
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (host && host !== canonical.host) {
      const target = new URL(request.nextUrl.pathname + request.nextUrl.search, canonical);
      return NextResponse.redirect(target, 308);
    }
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const ga = "https://*.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Dev only: the Next.js dev overlay injects inline styles, and a nonce in
    // the list would make browsers ignore 'unsafe-inline'.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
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

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  // Auth rate limits and the audit log key on this; overwrite whatever the
  // client sent with the last X-Forwarded-For hop (added by Coolify's proxy).
  const ip = request.headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
  if (ip) requestHeaders.set("x-client-ip", ip);
  else requestHeaders.delete("x-client-ip");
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
      // Everything except static assets and the legacy builder's paths
      // (/build, /api, /preview and the files its page loads).
      source:
        "/((?!_next/static|_next/image|favicon.ico|apple-icon.png|icon.svg|og.png|robots.txt|healthz|build|api|preview|app\\.js|styles\\.css|apple-touch-icon\\.png|icon-512\\.png).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
