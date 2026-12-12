// Test instances on Cloudflare Containers.
//
// The web app forwards test-instance traffic here (apps/web/src/lib/
// preview-proxy.ts) with a shared secret and the signed-in user's ID. Each
// instance runs in its own container: the Worker names the instance, and
// the PreviewBox Durable Object with that name starts the container and
// forwards to it, so every request for an instance reaches the one process
// that holds it. The Limits object (one per user) applies the same limits
// the shared preview service applies per address, and each instance stops
// an hour after it started, however busy (an alarm on its PreviewBox).
//
// The container runs the usual preview binary (cmd/openharness, role
// preview) in edge mode: one instance, the ID taken from the Worker.

import { DurableObject } from "cloudflare:workers";
import * as limits from "./limits";

interface Env {
  PREVIEW_BOX: DurableObjectNamespace<PreviewBox>;
  LIMITS: DurableObjectNamespace<Limits>;
  // Same value as the web app's PREVIEW_EDGE_SECRET (wrangler secret put).
  PREVIEW_SECRET?: string;
}

const PORT = 7070;
const SECRET_HEADER = "x-preview-secret";
const USER_HEADER = "x-openharness-user";
const ID_HEADER = "x-openharness-preview-id";
const INSTANCE_PATH = /^\/preview\/(p[0-9a-f]{24})(?:\/|$)/;

function json(status: number, body: unknown, headers: HeadersInit = {}): Response {
  return Response.json(body, { status, headers });
}

// The shapes the preview service itself uses: OpenAI-style under /preview/,
// a plain message elsewhere (cmd/openharness/main.go).
function failure(path: string, status: number, message: string, type: string, headers: HeadersInit = {}): Response {
  return path.startsWith("/preview/")
    ? json(status, { error: { message, type } }, headers)
    : json(status, { error: message }, headers);
}

async function authorized(req: Request, env: Env): Promise<boolean> {
  const want = env.PREVIEW_SECRET;
  const got = req.headers.get(SECRET_HEADER);
  if (!want || !got) return false;
  const enc = new TextEncoder();
  const [a, b] = [enc.encode(want), enc.encode(got)];
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

// Whose limits apply: the user the web app vouches for, else the address.
function caller(req: Request): string {
  const user = req.headers.get(USER_HEADER)?.trim();
  if (user) return "user:" + user;
  const ip = req.headers.get("x-client-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return "ip:" + (ip || "unknown");
}

function newInstanceId(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return "p" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// What reaches the container: no secret, plus the instance ID when starting.
function forwardRequest(req: Request, id?: string): Request {
  const headers = new Headers(req.headers);
  headers.delete(SECRET_HEADER);
  headers.delete(ID_HEADER);
  if (id) headers.set(ID_HEADER, id);
  return new Request(req, { headers });
}

function tooMany(path: string, what: string, retryAfter: number): Response {
  return failure(path, 429, `Too many ${what}. Try again in ${retryAfter}s.`, "rate_limit", {
    "retry-after": String(retryAfter),
  });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return json(200, { status: "ok" });
    // Only the web app may call this; anyone else learns nothing.
    if (!(await authorized(req, env))) return new Response("Not found", { status: 404 });
    const who = env.LIMITS.getByName(caller(req));

    if (url.pathname === "/api/preview") {
      if (req.method !== "POST") return failure(url.pathname, 405, "method not allowed", "invalid_request");
      const id = newInstanceId();
      const r = await who.start(id, Date.now());
      if (!r.ok) return tooMany(url.pathname, "test instances", r.retryAfter);
      // The user's least recently used instance makes room for this one.
      for (const old of r.evict) ctx.waitUntil(env.PREVIEW_BOX.getByName(old).stop());
      let res: Response;
      try {
        res = await env.PREVIEW_BOX.getByName(id).fetch(forwardRequest(req, id));
      } catch (err) {
        console.error("preview start failed", id, String(err));
        res = failure(url.pathname, 503, "Test instances are unavailable right now. Try again shortly.", "unavailable");
      }
      if (!res.ok) ctx.waitUntil(who.forget(id).then(() => env.PREVIEW_BOX.getByName(id).stop()));
      return res;
    }

    const m = INSTANCE_PATH.exec(url.pathname);
    if (m) {
      const id = m[1];
      const r = await who.use(id, req.method === "POST", Date.now());
      // Not one of this user's instances (or expired): the same answer either way.
      if (r.notFound) return failure(url.pathname, 404, "Test instance not found or expired. Start a new one.", "not_found");
      if (!r.ok) return tooMany(url.pathname, "messages", r.retryAfter);
      return env.PREVIEW_BOX.getByName(id).fetch(forwardRequest(req));
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

// One test instance: its container and the requests for it.
export class PreviewBox extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // The timeout does not survive the object restarting; set it again.
    const c = ctx.container;
    if (c?.running) ctx.blockConcurrencyWhile(() => c.setInactivityTimeout(limits.LIMITS.idleMs));
  }

  private get container(): Container {
    const c = this.ctx.container;
    if (!c) throw new Error("PreviewBox has no container (check the exports entry in wrangler.jsonc)");
    return c;
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const c = this.container;
    if (c.running) {
      // The alarm normally stops it on time; this covers a late alarm.
      const started = await this.ctx.storage.get<number>("started");
      if (started !== undefined && limits.expired(started, Date.now())) {
        await this.expire();
        return failure(url.pathname, 404, "This test instance reached its 1-hour limit. Start a new one.", "not_found");
      }
    }
    if (!c.running) {
      // A stopped container lost its instance; only a start brings one up.
      if (url.pathname !== "/api/preview") {
        return failure(url.pathname, 404, "Test instance not found or expired. Start a new one.", "not_found");
      }
      c.start({
        image: c.images.base,
        // Agents call model providers and the visitor's tools. The binary
        // still refuses private addresses after DNS (public mode).
        enableInternet: true,
        instance: "basic",
        env: { OPENHARNESS_PREVIEW_EDGE: "1" },
      });
      await c.setInactivityTimeout(limits.LIMITS.idleMs);
      // However busy, the instance stops when its lifetime is up.
      const now = Date.now();
      await this.ctx.storage.put("started", now);
      await this.ctx.storage.setAlarm(now + limits.LIMITS.lifetimeMs);
      await this.ready();
    }
    return c.getTcpPort(PORT).fetch(new Request("http://container" + url.pathname + url.search, req));
  }

  // Waits for the binary's health check (start() returns before it listens).
  private async ready(): Promise<void> {
    const port = this.container.getTcpPort(PORT);
    for (let i = 0; i < 100; i++) {
      try {
        const res = await port.fetch("http://container/healthz", { signal: AbortSignal.timeout(1000) });
        if (res.ok) return;
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("container did not become healthy");
  }

  async stop(): Promise<void> {
    if (this.ctx.container?.running) await this.ctx.container.destroy();
  }

  // The lifetime is up (see LIMITS.lifetimeMs).
  override async alarm(): Promise<void> {
    await this.expire();
  }

  private async expire(): Promise<void> {
    await this.stop();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}

// One user's (or address's) running instances and hourly counts.
export class Limits extends DurableObject<Env> {
  private async load(): Promise<limits.State> {
    return (await this.ctx.storage.get<limits.State>("state")) ?? limits.emptyState();
  }

  async start(id: string, now: number) {
    const r = limits.start(await this.load(), id, now);
    await this.ctx.storage.put("state", r.state);
    return r.ok ? { ok: true as const, evict: r.evict } : { ok: false as const, retryAfter: r.retryAfter };
  }

  async use(id: string, message: boolean, now: number) {
    const r = limits.use(await this.load(), id, message, now);
    await this.ctx.storage.put("state", r.state);
    if (r.ok) return { ok: true as const, notFound: false as const };
    if ("notFound" in r) return { ok: false as const, notFound: true as const };
    return { ok: false as const, notFound: false as const, retryAfter: r.retryAfter };
  }

  async forget(id: string): Promise<void> {
    await this.ctx.storage.put("state", limits.forget(await this.load(), id));
  }
}
