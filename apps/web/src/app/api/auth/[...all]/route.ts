import { auth } from "@/lib/auth";
import { withRequestInfo } from "@/lib/audit";
import { withClientIp } from "@/lib/client-ip";

// Better Auth's endpoints (sign-in, sign-up, sessions, orgs, 2FA, passkeys,
// JWKS at /api/auth/jwks). The client IP header is set here too, overwriting
// anything the client sent, so rate limits don't depend on src/proxy.ts.
async function handle(request: Request): Promise<Response> {
  const headers = withClientIp(request.headers);
  const req = new Request(request, { headers });
  return withRequestInfo(headers, () => auth().handler(req));
}

export const GET = handle;
export const POST = handle;
