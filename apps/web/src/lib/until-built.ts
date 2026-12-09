import type { BuildResult } from "@/app/(app)/harnesses/actions";

/**
 * Asks again while a build is still running. Each request waits about 80
 * seconds at most (Cloudflare cuts off longer silent ones); the build itself
 * carries on in between. Stops asking when `signal` aborts (the page or
 * editor was left).
 */
export async function untilBuilt(ask: () => Promise<BuildResult>, signal?: AbortSignal): Promise<BuildResult> {
  const giveUp = Date.now() + 15 * 60_000;
  for (;;) {
    if (signal?.aborted) return { ok: false, error: "Stopped waiting for the build. It finishes in the background; see Builds on the harness page." };
    const res = await ask();
    if (res.ok || !res.pending) return res;
    if (Date.now() > giveUp) return { ok: false, error: "The build is taking unusually long. Try again in a few minutes." };
  }
}
