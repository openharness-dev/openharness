import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents } from "@/db/schema";
import { uuidv7 } from "@/lib/ids";

type RequestInfo = { ip?: string; userAgent?: string };
const requestInfo = new AsyncLocalStorage<RequestInfo>();

/** Client IP: the last X-Forwarded-For hop, which Coolify's proxy appended. */
export function clientIp(headers: Headers): string | undefined {
  const hops = headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean);
  return hops?.at(-1) || headers.get("x-real-ip") || undefined;
}

/** Runs fn with the request's IP and user agent available to recordAudit. */
export function withRequestInfo<T>(headers: Headers, fn: () => T): T {
  return requestInfo.run(
    { ip: clientIp(headers), userAgent: headers.get("user-agent")?.slice(0, 300) ?? undefined },
    fn,
  );
}

type AuditInput = {
  orgId: string;
  actorId: string;
  action: string;
  resource: string;
  summary?: string;
};

/**
 * Appends an audit event. audit_events has row-level security keyed on the
 * transaction's app.org_id, so the insert sets it first and runs as the
 * tenant role; a write for another org would be rejected by the database.
 */
export async function recordAudit(e: AuditInput): Promise<void> {
  const info = requestInfo.getStore() ?? {};
  await db().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${e.orgId}, true)`);
    // Row-level security must apply even if the connection's role could
    // bypass it (see drizzle/0003_tenant_role.sql).
    await tx.execute(sql`set local role openharness_tenant`);
    await tx.insert(auditEvents).values({
      id: uuidv7(),
      orgId: e.orgId,
      actorId: e.actorId,
      action: e.action,
      resource: e.resource,
      summary: e.summary?.slice(0, 500),
      ip: info.ip,
      userAgent: info.userAgent,
    });
  });
}
