import { api } from "@/lib/api";
import type { HarnessDetail } from "@/lib/harness-types";
import { ID, json, routeOrg, specFilename } from "@/lib/route-auth";

// Downloads the current draft as a .harness.json file.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await routeOrg();
  if (ctx instanceof Response) return ctx;
  if (!ID.test(id)) return json(404, { error: { code: "not_found", message: "No such harness." } });
  const res = await api<HarnessDetail>(`/v1/orgs/${ctx.org.id}/harnesses/${id}`);
  if (!res.ok) return json(res.status, { error: { code: res.code, message: res.message } });
  return new Response(JSON.stringify(res.data.draft, null, 2) + "\n", {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${specFilename(res.data.name, "-draft")}"`,
      "Cache-Control": "no-store",
    },
  });
}
