import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import { can, requireOrg } from "@/lib/session";
import { LinkButton, Panel, TableFrame } from "@/components/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { AUDIT_ACTIONS as ACTIONS, type AuditEvent } from "@/lib/audit-labels";

export const metadata: Metadata = { title: "Audit log" };

const DESCRIPTION =
  "Every change to members, invitations, settings and harnesses. Kept for a year, even after the organization is deleted.";

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const { org, role } = await requireOrg();
  if (!can(role, { audit: ["read"] })) redirect("/settings/org");
  const { before } = await searchParams;
  const qs = new URLSearchParams({ limit: "50", ...(before ? { before } : {}) });
  const res = await api<{ events: AuditEvent[]; next: string | null }>(`/v1/orgs/${org.id}/audit-events?${qs}`);

  if (!res.ok) {
    return (
      <Panel title="Audit log">
        <Alert>Couldn&apos;t load the audit log: {res.message}</Alert>
      </Panel>
    );
  }
  const { events, next } = res.data;
  return (
    <div className="flex flex-col gap-4">
      {events.length === 0 ? (
        <Panel title="Audit log" description={DESCRIPTION}>
          <p>Nothing yet.</p>
        </Panel>
      ) : (
        <Panel title="Audit log" description={DESCRIPTION}>
          <TableFrame>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">When</TableHead>
                  <TableHead scope="col">Who</TableHead>
                  <TableHead scope="col">What</TableHead>
                  <TableHead scope="col">IP</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {events.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <LocalTime iso={new Date(e.at).toISOString()} />
                    </TableCell>
                    <TableCell>{e.actorName ?? "Deleted user"}</TableCell>
                    <TableCell className="whitespace-normal">
                      {ACTIONS[e.action] ?? e.action} {e.summary ?? ""}
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-xs">{e.ip ?? ""}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableFrame>
        </Panel>
      )}
      {next || before ? (
        <div className="flex flex-wrap items-center gap-2">
          {before ? (
            <LinkButton variant="outline" href="/settings/org/audit">
              Newest
            </LinkButton>
          ) : null}
          {next ? (
            <LinkButton variant="outline" href={`/settings/org/audit?before=${next}`}>
              Older
            </LinkButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
