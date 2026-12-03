import "server-only";
import { siteUrl } from "@/env";
import { getSession, requireOrg, type OrgContext } from "@/lib/session";

// Helpers for route handlers called by the browser with fetch (the builder,
// downloads). They answer with JSON statuses instead of redirecting.

export const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The signed-in user's org context, or a 401 response. */
export async function routeOrg(): Promise<OrgContext | Response> {
  if (!(await getSession())) return json(401, { error: { code: "unauthenticated", message: "Sign in first." } });
  return requireOrg();
}

/**
 * CSRF check for mutating route handlers: the request must come from this
 * app's own pages. (Server actions get this from Next.js; route handlers
 * don't.) SameSite=Lax cookies are the second layer.
 */
export function sameOrigin(request: Request): Response | undefined {
  const origin = request.headers.get("origin");
  const allowed = new URL(siteUrl()).origin;
  if (origin !== allowed) return json(403, { error: { code: "forbidden", message: "Cross-site request refused." } });
}

/** A safe file name for a downloaded spec. */
export function specFilename(name: string, suffix: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "harness";
  return `${base}${suffix}.harness.json`;
}
