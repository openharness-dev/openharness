import { api } from "@/lib/api";
import type { HarnessDetail, Version } from "@/lib/harness-types";
import { ID, json, routeOrg, specFilename } from "@/lib/route-auth";

// Downloads one version as a .harness.json file (importable into the builder).
export async function GET(_: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await params;
  const ctx = await routeOrg();
  if (ctx instanceof Response) return ctx;
  const number = Number(n);
  if (!ID.test(id) || !Number.isInteger(number) || number < 1) {
    return json(404, { error: { code: "not_found", message: "No such version." } });
  }
  const [h, v] = await Promise.all([
    api<HarnessDetail>(`/v1/orgs/${ctx.org.id}/harnesses/${id}`),
    api<Version>(`/v1/orgs/${ctx.org.id}/harnesses/${id}/versions/${number}`),
  ]);
  if (!v.ok) return json(v.status, { error: { code: v.code, message: v.message } });
  const name = h.ok ? h.data.name : "harness";
  return new Response(JSON.stringify(v.data.spec, null, 2) + "\n", {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${specFilename(name, `-v${number}`)}"`,
      "Cache-Control": "no-store",
      "X-Spec-Sha256": v.data.sha256,
    },
  });
}
