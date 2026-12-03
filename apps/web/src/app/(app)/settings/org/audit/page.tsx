import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";

export const metadata: Metadata = { title: "Audit log" };

type AuditEvent = {
  id: string;
  action: string;
  resource: string;
  summary: string | null;
  actorName: string | null;
  ip: string | null;
  at: string;
};

const ACTIONS: Record<string, string> = {
  "org.create": "Created the organization",
  "org.update": "Updated the organization",
  "invitation.create": "Invited",
  "invitation.cancel": "Cancelled an invitation for",
  "invitation.accept": "Accepted an invitation:",
  "member.role": "Changed a role:",
  "member.remove": "Removed a member",
  "harness.create": "Created harness",
  "harness.update": "Updated a harness:",
  "harness.delete": "Deleted harness",
  "version.create": "Saved version",
  "version.restore": "Restored",
  "environment.promote": "Promoted",
};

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
        <p className="alert error">Couldn&apos;t load the audit log: {res.message}</p>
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
          <table className="table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What</th>
                <th scope="col">IP</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="muted">
                    <LocalTime iso={new Date(e.at).toISOString()} />
                  </td>
                  <td>{e.actorName ?? "Deleted user"}</td>
                  <td>
                    {ACTIONS[e.action] ?? e.action} {e.summary ?? ""}
                  </td>
                  <td className="muted mono">{e.ip ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next ? (
        <div className="btn-row mt">
          <Link className="btn secondary" href={`/settings/org/audit?before=${next}`}>
            Older
          </Link>
        </div>
      ) : null}
    </div>
  );
}
