import { auth } from "@/lib/auth";
import { clientIp, withRequestInfo } from "@/lib/audit";

// Better Auth's endpoints (sign-in, sign-up, sessions, orgs, 2FA, passkeys,
// JWKS at /api/auth/jwks). /api paths skip src/proxy.ts, so the client IP
// header is set here, overwriting anything the client sent.
async function handle(request: Request): Promise<Response> {
  const headers = new Headers(request.headers);
  const ip = clientIp(headers);
  if (ip) headers.set("x-client-ip", ip);
  else headers.delete("x-client-ip");
  const req = new Request(request, { headers });
  return withRequestInfo(headers, () => auth().handler(req));
}

export const GET = handle;
export const POST = handle;
