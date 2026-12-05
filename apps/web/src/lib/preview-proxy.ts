import { auth } from "@/lib/auth";
import { withClientIp } from "@/lib/client-ip";

// Test instances run in their own service: the compose `preview` service, or
// Cloudflare Containers behind a Worker (edge/preview). This forwards to it
// at request time, so PREVIEW_INTERNAL_URL is read when the app runs rather
// than baked in when it is built.
//
// With PREVIEW_EDGE_SECRET set (the Worker), every request carries that
// secret and the signed-in user's ID: the Worker's per-user limits key on it.
// src/proxy.ts has already required a session for these paths.

export const PREVIEW_SECRET_HEADER = "x-preview-secret";
export const PREVIEW_USER_HEADER = "x-openharness-user";

function previewBase(): string {
  const url =
    process.env.PREVIEW_INTERNAL_URL ??
    (process.env.BUILDER_INTERNAL_URL ? process.env.BUILDER_INTERNAL_URL : "http://preview:7070");
  return url.replace(/\/+$/, "");
}

// Hop-by-hop and framing headers fetch() sets itself.
const DROP_REQUEST = ["host", "connection", "content-length", "transfer-encoding", "keep-alive", "expect", "cookie"];
const DROP_RESPONSE = ["connection", "content-encoding", "content-length", "transfer-encoding", "keep-alive"];

export async function forwardToPreview(request: Request, path: string): Promise<Response> {
  const incoming = new URL(request.url);
  const target = previewBase() + path + incoming.search;

  const headers = withClientIp(request.headers);
  for (const h of [...DROP_REQUEST, PREVIEW_SECRET_HEADER, PREVIEW_USER_HEADER]) headers.delete(h);
  const secret = process.env.PREVIEW_EDGE_SECRET;
  if (secret) {
    const session = await auth()
      .api.getSession({ headers: request.headers })
      .catch(() => null);
    if (!session) {
      return Response.json({ error: { message: "Sign in to use this.", type: "unauthenticated" } }, { status: 401 });
    }
    headers.set(PREVIEW_SECRET_HEADER, secret);
    headers.set(PREVIEW_USER_HEADER, session.user.id);
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      // Streams the request body instead of buffering it (Node's fetch).
      ...(hasBody ? { duplex: "half" } : {}),
      redirect: "manual",
      cache: "no-store",
      // A visitor closing the chat stops the agent's stream upstream.
      signal: request.signal,
    } as RequestInit);
  } catch {
    return Response.json(
      { error: { message: "Test instances are unavailable right now. Try again shortly.", type: "unavailable" } },
      { status: 502 },
    );
  }

  const out = new Headers(upstream.headers);
  for (const h of DROP_RESPONSE) out.delete(h);
  // Server-sent events must reach the browser as they are written.
  out.set("cache-control", out.get("cache-control") ?? "no-store");
  out.set("x-accel-buffering", "no");
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}
