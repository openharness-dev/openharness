import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import { statusPill, type Deployment } from "@/lib/deploy-types";
import { requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";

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
        <p className="alert error">Couldn&apos;t load deployments: {res.message}</p>
      ) : res.data.deployments.length === 0 ? (
        <div className="card section">
          <h2>Nothing deployed yet</h2>
          <p>
            Connect an AWS account, point a harness environment at a version, then use <strong>Deploy</strong> on the harness page.
          </p>
        </div>
      ) : (
        <div className="card table-card section">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Harness</th>
                <th scope="col">Status</th>
                <th scope="col">Where</th>
                <th scope="col">Last heartbeat</th>
              </tr>
            </thead>
            <tbody>
              {res.data.deployments.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link href={`/deployments/${d.id}`} className="strong-link">
                      {d.harnessName}
                    </Link>{" "}
                    <span className="pill muted">
                      {d.environment} v{d.version}
                    </span>
                    <div className="muted small mono">{d.slug}</div>
                  </td>
                  <td>
                    <span className={`pill ${statusPill[d.status]}`}>{d.status}</span>
                    {d.statusMessage ? <div className="muted small">{d.statusMessage}</div> : null}
                  </td>
                  <td className="muted small">
                    {d.connectionName} · {d.region} · {d.instanceType}
                  </td>
                  <td className="muted">{d.lastHeartbeatAt ? <LocalTime iso={d.lastHeartbeatAt} /> : "never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
