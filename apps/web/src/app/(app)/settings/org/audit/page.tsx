import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import { can, requireOrg } from "@/lib/session";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/carbon";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { LinkButton } from "@/components/carbon";
import { AUDIT_ACTIONS as ACTIONS, type AuditEvent } from "@/lib/audit-labels";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const { org, role } = await requireOrg();
  if (!can(role, { audit: ["read"] })) redirect("/settings/org");
  const { before } = await searchParams;
  const qs = new URLSearchParams({ limit: "50", ...(before ? { before } : {}) });
  const res = await api<{ events: AuditEvent[]; next: string | null }>(`/v1/orgs/${org.id}/audit-events?${qs}`);

  if (!res.ok) {
    return (
      <div className="card section">
        <h2>Audit log</h2>
        <Alert>Couldn&apos;t load the audit log: {res.message}</Alert>
      </div>
    );
  }
  const { events, next } = res.data;
  return (
    <div className="card section">
      <h2>Audit log</h2>
      <p>Every change to members, invitations, settings and harnesses. Kept for a year, even after the organization is deleted.</p>
      {events.length === 0 ? (
        <p className="empty">Nothing yet.</p>
      ) : (
        <div className="table-card">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeader scope="col">When</TableHeader>
                <TableHeader scope="col">Who</TableHeader>
                <TableHeader scope="col">What</TableHeader>
                <TableHeader scope="col">IP</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {events.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="muted">
                    <LocalTime iso={new Date(e.at).toISOString()} />
                  </TableCell>
                  <TableCell>{e.actorName ?? "Deleted user"}</TableCell>
                  <TableCell>
                    {ACTIONS[e.action] ?? e.action} {e.summary ?? ""}
                  </TableCell>
                  <TableCell className="muted mono">{e.ip ?? ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {next || before ? (
        <div className="btn-row mt">
          {before ? (
            <LinkButton kind="tertiary" href="/settings/org/audit">
              Newest
            </LinkButton>
          ) : null}
          {next ? (
            <LinkButton kind="tertiary" href={`/settings/org/audit?before=${next}`}>
              Older
            </LinkButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
