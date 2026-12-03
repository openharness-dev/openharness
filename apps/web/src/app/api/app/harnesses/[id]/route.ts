import { api } from "@/lib/api";
import type { HarnessDetail } from "@/lib/harness-types";
import { ID, json, routeOrg } from "@/lib/route-auth";
import { can } from "@/lib/session";

// The builder (/build?harness=<id>) loads a saved harness's draft from here.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await routeOrg();
  if (ctx instanceof Response) return ctx;
  if (!ID.test(id)) return json(404, { error: { code: "not_found", message: "No such harness." } });
  const res = await api<HarnessDetail>(`/v1/orgs/${ctx.org.id}/harnesses/${id}`);
  if (!res.ok) return json(res.status, { error: { code: res.code, message: res.message } });
  const h = res.data;
  return json(200, {
    id: h.id,
    name: h.name,
    org: ctx.org.name,
    revision: h.revision,
    updatedAt: h.updatedAt,
    updatedBy: h.updatedBy,
    latestVersion: h.latestVersion,
    draft: h.draft,
    canWrite: can(ctx.role, { harness: ["write"] }),
  });
}
