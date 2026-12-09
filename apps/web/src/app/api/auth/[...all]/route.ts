import { auth } from "@/lib/auth";
import { withRequestInfo } from "@/lib/audit";
import { withClientIp } from "@/lib/client-ip";

// Better Auth's endpoints (sign-in, sign-up, sessions, orgs, 2FA, passkeys,
// JWKS at /api/auth/jwks). The client IP header is set here too, overwriting
// anything the client sent, so rate limits don't depend on src/proxy.ts.
async function handle(request: Request): Promise<Response> {
  const headers = withClientIp(request.headers);
  // Built from the parts rather than new Request(request, …): Node 26's
  // undici no longer accepts Next's request object as the input there.
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const req = new Request(request.url, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    signal: request.signal,
    // Required by undici when the body is a stream.
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit);
  return withRequestInfo(headers, () => auth().handler(req));
}

export const GET = handle;
export const POST = handle;
