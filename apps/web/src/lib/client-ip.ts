import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

// Who is calling? Rate limits and the audit log depend on this, so it must
// not be something a visitor can choose.
//
// - Behind Cloudflare, the address is in CF-Connecting-IP. That header is
//   trusted only together with EDGE_SECRET, which a Cloudflare rule adds to
//   our own domain's requests. Coming from a Cloudflare address proves
//   nothing: anyone can send requests from a Worker.
// - Otherwise it is the last X-Forwarded-For hop, added by Coolify's proxy.

export const EDGE_SECRET_HEADER = "x-edge-secret";

function fromOurEdge(headers: Headers): boolean {
  const want = process.env.EDGE_SECRET;
  const got = headers.get(EDGE_SECRET_HEADER);
  if (!want || !got) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function clientIp(headers: Headers): string | undefined {
  if (fromOurEdge(headers)) {
    const ip = headers.get("cf-connecting-ip")?.trim();
    if (ip && isIP(ip)) return ip;
  }
  const hops = headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return hops?.at(-1) || headers.get("x-real-ip") || undefined;
}

/**
 * Request headers to pass on: the caller's address is the only
 * X-Forwarded-For hop (the builder and preview services read that), and the
 * edge secret goes no further.
 */
export function withClientIp(original: Headers): Headers {
  const headers = new Headers(original);
  const ip = clientIp(original);
  for (const h of [EDGE_SECRET_HEADER, "cf-connecting-ip", "x-real-ip"]) headers.delete(h);
  for (const h of ["x-forwarded-for", "x-client-ip"]) {
    if (ip) headers.set(h, ip);
    else headers.delete(h);
  }
  return headers;
}
