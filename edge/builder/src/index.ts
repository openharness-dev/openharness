// Remote builds on Cloudflare Containers.
//
// The builder service on the server (builder/remote.go) sends the compile
// step here with a shared secret: a spec and a target in, the raw binary
// out. A small pool of containers runs the usual binary in its "compiler"
// role with a warm Go build cache; the BuildBox Durable Object for each slot
// starts its container and forwards to it. Hashing, signing, caching and
// downloads stay on the server, so nothing here holds a key, and the
// containers get no internet access (the runtime source has no modules to
// fetch).

import { DurableObject } from "cloudflare:workers";
import { poolSize, slotFor } from "./pool";

interface Env {
  BUILD_BOX: DurableObjectNamespace<BuildBox>;
  // Same value as the server's BUILD_EDGE_SECRET (wrangler secret put).
  BUILD_SECRET?: string;
  // How many containers share the builds (wrangler.jsonc vars).
  POOL_SIZE?: string;
}

const PORT = 7070;
const SECRET_HEADER = "x-build-secret";
const MAX_BODY = 2 << 20;
// A warm container answers the next build in about a second; after this
// long without one it stops, and costs nothing until the next.
const IDLE_MS = 10 * 60 * 1000;

function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

async function authorized(req: Request, env: Env): Promise<boolean> {
  const want = env.BUILD_SECRET;
  const got = req.headers.get(SECRET_HEADER);
  if (!want || !got) return false;
  const enc = new TextEncoder();
  const [a, b] = [enc.encode(want), enc.encode(got)];
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return json(200, { status: "ok" });
    // Only the builder service may call this; anyone else learns nothing.
    if (!(await authorized(req, env))) return new Response("Not found", { status: 404 });
    if (url.pathname !== "/compile") return new Response("Not found", { status: 404 });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });

    const body = await req.arrayBuffer();
    if (body.byteLength > MAX_BODY) return json(413, { error: "request too large" });
    const slot = await slotFor(body, poolSize(env.POOL_SIZE));
    try {
      return await env.BUILD_BOX.getByName("builder-" + slot).compile(body);
    } catch (err) {
      console.error("compile failed", slot, String(err));
      return json(503, { error: "Builds are unavailable right now. Try again shortly." });
    }
  },
} satisfies ExportedHandler<Env>;

// One container of the pool.
export class BuildBox extends DurableObject<Env> {
  private starting?: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // The timeout does not survive the object restarting; set it again.
    const c = ctx.container;
    if (c?.running) ctx.blockConcurrencyWhile(() => c.setInactivityTimeout(IDLE_MS));
  }

  private get container(): Container {
    const c = this.ctx.container;
    if (!c) throw new Error("BuildBox has no container (check the exports entry in wrangler.jsonc)");
    return c;
  }

  async compile(body: ArrayBuffer): Promise<Response> {
    await this.ensureRunning();
    return this.container.getTcpPort(PORT).fetch("http://container/compile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
  }

  // Several builds can arrive while the container starts; they share one start.
  private ensureRunning(): Promise<void> {
    if (this.container.running) return Promise.resolve();
    this.starting ??= this.start().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async start(): Promise<void> {
    const c = this.container;
    c.start({ image: c.images.base, enableInternet: false, instance: "standard-2" });
    await c.setInactivityTimeout(IDLE_MS);
    // start() returns before the binary listens; the first start also
    // pulls the image onto the machine, so allow up to a minute.
    const port = c.getTcpPort(PORT);
    for (let i = 0; i < 300; i++) {
      try {
        const res = await port.fetch("http://container/healthz", { signal: AbortSignal.timeout(1000) });
        if (res.ok) return;
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("container did not become healthy");
  }
}
