import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import { statusPill, type Deployment } from "@/lib/deploy-types";
import { requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { StatusTag, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/carbon";

export const metadata: Metadata = { title: "Deployments" };

export default async function DeploymentsPage() {
  const { org } = await requireOrg();
  const res = await api<{ deployments: Deployment[] }>(`/v1/orgs/${org.id}/deployments`);

  return (
    <main className="page">
      <h1 className="page-title">Deployments</h1>
      <p className="page-sub">
        {org.name}&apos;s agents, live in your own AWS, Google Cloud or Azure account behind HTTPS endpoints you control.
        Ship one from any harness page once you&apos;ve <Link href="/cloud-accounts">connected a cloud account</Link>.
      </p>
      {!res.ok ? (
        <Alert>Couldn&apos;t load deployments: {res.message}</Alert>
      ) : res.data.deployments.length === 0 ? (
        <div className="card section">
          <h2>Nothing deployed yet</h2>
          <p>
            Connect an AWS account, point a harness environment at a version, then use <strong>Deploy</strong> on the harness page.
          </p>
        </div>
      ) : (
        <div className="card table-card section">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeader>Harness</TableHeader>
                <TableHeader>Status</TableHeader>
                <TableHeader>Where</TableHeader>
                <TableHeader>Last heartbeat</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {res.data.deployments.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <Link href={`/deployments/${d.id}`} className="strong-link">
                      {d.harnessName}
                    </Link>{" "}
                    <StatusTag tone="muted">
                      {d.environment} v{d.version}
                    </StatusTag>
                    <div className="muted small mono">{d.slug}</div>
                  </TableCell>
                  <TableCell>
                    <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                    {d.statusMessage ? <div className="muted small">{d.statusMessage}</div> : null}
                  </TableCell>
                  <TableCell className="muted small">
                    {d.connectionName} · {d.region} · {d.instanceType}
                  </TableCell>
                  <TableCell className="muted">{d.lastHeartbeatAt ? <LocalTime iso={d.lastHeartbeatAt} /> : "never"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </main>
  );
}
