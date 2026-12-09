import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import { can, requireOrg } from "@/lib/session";
import {
  LinkButton,
  Panel,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/carbon";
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
    <Stack gap={5}>
      {events.length === 0 ? (
        <Panel title="Audit log" description={DESCRIPTION}>
          <p className="cds--type-body-long-01">Nothing yet.</p>
        </Panel>
      ) : (
        <TableContainer title="Audit log" description={DESCRIPTION}>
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
                  <TableCell>
                    <LocalTime iso={new Date(e.at).toISOString()} />
                  </TableCell>
                  <TableCell>{e.actorName ?? "Deleted user"}</TableCell>
                  <TableCell>
                    {ACTIONS[e.action] ?? e.action} {e.summary ?? ""}
                  </TableCell>
                  <TableCell>
                    <span className="cds--type-code-01">{e.ip ?? ""}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {next || before ? (
        <Stack orientation="horizontal" gap={3}>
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
        </Stack>
      ) : null}
    </Stack>
  );
}
