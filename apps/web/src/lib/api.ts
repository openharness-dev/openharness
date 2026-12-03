import "server-only";
import { headers } from "next/headers";
import { env } from "@/env";
import { auth } from "@/lib/auth";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

/**
 * Calls the Go control-plane API as the signed-in user, with a 5-minute
 * access token minted for this request. The API checks the user's role
 * itself; nothing here grants access.
 */
export async function api<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const h = await headers();
  let token: string;
  try {
    ({ token } = await auth().api.getToken({ headers: h }));
  } catch {
    return { ok: false, status: 401, error: "Not signed in" };
  }
  try {
    const res = await fetch(`${env().API_INTERNAL_URL}${path}`, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
      headers: {
        ...init?.headers,
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "X-Request-Id": h.get("x-request-id") ?? crypto.randomUUID(),
      },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, error: body?.error?.message ?? `HTTP ${res.status}` };
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, status: 503, error: "The API is unreachable right now." };
  }
}
