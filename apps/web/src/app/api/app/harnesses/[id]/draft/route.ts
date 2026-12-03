import { api } from "@/lib/api";
import type { HarnessSummary } from "@/lib/harness-types";
import { ID, json, routeOrg, sameOrigin } from "@/lib/route-auth";

// Builder autosave. The API rejects a stale revision with 409 (someone else
// saved since this page loaded) unless force is set.
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = sameOrigin(request);
  if (refused) return refused;
  const { id } = await params;
  const ctx = await routeOrg();
  if (ctx instanceof Response) return ctx;
  if (!ID.test(id)) return json(404, { error: { code: "not_found", message: "No such harness." } });
  let body: { spec?: unknown; revision?: unknown; force?: unknown };
  try {
    body = await request.json();
  } catch {
    return json(400, { error: { code: "bad_request", message: "Invalid JSON." } });
  }
  const res = await api<HarnessSummary>(`/v1/orgs/${ctx.org.id}/harnesses/${id}/draft`, {
    method: "PUT",
    body: { spec: body.spec, revision: Number(body.revision) || 0, force: body.force === true },
  });
  if (!res.ok) return json(res.status, { error: { code: res.code, message: res.message, ...res.details } });
  return json(200, { revision: res.data.revision, updatedAt: res.data.updatedAt });
}
