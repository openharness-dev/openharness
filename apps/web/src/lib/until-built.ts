import type { BuildResult } from "@/app/(app)/harnesses/actions";

/**
 * Asks again while a build is still running. Each request waits about 80
 * seconds at most (Cloudflare cuts off longer silent ones); the build itself
 * carries on in between.
 */
export async function untilBuilt(ask: () => Promise<BuildResult>): Promise<BuildResult> {
  const giveUp = Date.now() + 15 * 60_000;
  for (;;) {
    const res = await ask();
    if (res.ok || !res.pending) return res;
    if (Date.now() > giveUp) return { ok: false, error: "The build is taking unusually long. Try again in a few minutes." };
  }
}
