import "server-only";
import { headers } from "next/headers";
import { cache } from "react";
import { env } from "@/env";
import { auth } from "@/lib/auth";

export type ApiError = { status: number; code: string; message: string; details?: Record<string, unknown> };
export type ApiResult<T> = { ok: true; status: number; data: T } | ({ ok: false } & ApiError);

/**
 * Calls the Go control-plane API as the signed-in user, with a 5-minute
 * access token minted for this request. The API checks the user's role
 * itself; nothing here grants access. The visitor's IP and user agent are
 * passed along for the audit log (the API is only reachable from here).
 */
/** One API token per server render: a page that calls the API several times
 *  reads the session and signs a token once, not once per call. */
const apiToken = cache(async () => (await auth().api.getToken({ headers: await headers() })).token);

export async function api<T>(path: string, init?: { method?: string; body?: unknown; timeoutMs?: number }): Promise<ApiResult<T>> {
  const h = await headers();
  let token: string;
  try {
    token = await apiToken();
  } catch {
    return { ok: false, status: 401, code: "unauthenticated", message: "Not signed in" };
  }
  try {
    const res = await fetch(`${env().API_INTERNAL_URL}${path}`, {
      method: init?.method ?? "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(init?.timeoutMs ?? 10_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
        "X-Request-Id": h.get("x-request-id") ?? crypto.randomUUID(),
        "X-Client-Ip": h.get("x-client-ip") ?? "",
        "X-Client-User-Agent": (h.get("user-agent") ?? "").slice(0, 300),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) {
      const { code = `http_${res.status}`, message = `HTTP ${res.status}`, ...details } = body?.error ?? {};
      return { ok: false, status: res.status, code, message, details };
    }
    return { ok: true, status: res.status, data: body as T };
  } catch {
    return { ok: false, status: 503, code: "unavailable", message: "The API is unreachable right now." };
  }
}
