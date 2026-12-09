import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import { statusPill, type DeploymentDetail } from "@/lib/deploy-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { AutoRefresh, DestroyButton, KeysPanel, RetryButton } from "./controls";

export const metadata: Metadata = { title: "Deployment" };

export default async function DeploymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { org, role } = await requireOrg();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const res = await api<DeploymentDetail>(`/v1/orgs/${org.id}/deployments/${id}`);
  if (!res.ok && res.status === 404) notFound();
  if (!res.ok) {
    return (
      <main className="page">
        <p className="alert error">Couldn&apos;t load this deployment: {res.message}</p>
      </main>
    );
  }
  const d = res.data;
  const canChange = can(role, { deployment: [d.environment === "production" ? "deployProduction" : "deploy"] });
  const live = d.status !== "destroyed" && d.status !== "destroying";
  const changing = d.status === "pending" || d.status === "provisioning" || d.status === "destroying";
  const secretName = d.outputs?.customerSecretName;
  const needed = d.outputs?.customerEnv ?? [];
  const secretExample = JSON.stringify(Object.fromEntries(needed.map((n) => [n, "…"])));

  return (
    <main className="page">
      <p className="crumbs">
        <Link href="/deployments">Deployments</Link> / <Link href={`/harnesses/${d.harnessId}`}>{d.harnessName}</Link> /
      </p>
      <h1 className="page-title">
        {d.harnessName} <span className="pill muted">{d.environment}</span> <span className={`pill ${statusPill[d.status]}`}>{d.status}</span>
      </h1>
      <p className="page-sub">
        v{d.version} on {d.instanceType} in {d.region} ({d.connectionName})
        {d.statusMessage && d.status !== "failed" ? ` · ${d.statusMessage}` : ""}
      </p>

      {changing ? <AutoRefresh /> : null}
      {d.status === "failed" && canChange ? (
        <section className="card section">
          <h2>Deployment failed</h2>
          <p>{d.statusMessage}</p>
          <p className="muted small">Every step is safe to repeat: Retry continues from whatever already exists in your account.</p>
          <RetryButton deploymentId={d.id} />
        </section>
      ) : null}

      {secretName && needed.length && live ? (
        <section className="card section">
          <h2>Your model keys</h2>
          <p>
            The agent reads {needed.join(", ")} from the secret <span className="mono">{secretName}</span> in your AWS account
            ({d.region}). OpenHarness created it empty and never reads it. Set the value{needed.length > 1 ? "s" : ""} in the AWS
            console (Secrets Manager → {secretName} → Retrieve secret value → Edit), or:
          </p>
          <pre className="verify">{`aws secretsmanager put-secret-value --region ${d.region} \
  --secret-id ${secretName} \
  --secret-string '${secretExample}'`}</pre>
          <p className="muted small">
            The agent picks it up within 5 minutes.{" "}
            {d.heartbeat?.ready === false ? "Right now it reports not ready, most likely because a key is missing." : null}
          </p>
        </section>
      ) : null}

      <section className="card section">
        <h2>Endpoint</h2>
        {d.endpointUrl ? <p className="mono">{d.endpointUrl}</p> : null}
        {d.status === "active" ? (
          <pre className="verify">{`curl ${d.endpointUrl}/chat/completions \\\n  -H "Authorization: Bearer $OPENHARNESS_API_KEY" -H "Content-Type: application/json" \\\n  -d '{"model":"agent","messages":[{"role":"user","content":"hi"}]}'`}</pre>
        ) : (
          <p className="muted">
            {d.status === "pending" || d.status === "provisioning"
              ? "Serves requests once the deployment is active."
              : d.status === "failed"
                ? "Not serving: the deployment failed (see Events)."
                : "Not serving."}
          </p>
        )}
        <p className="muted small">
          Last heartbeat:{" "}
          {d.lastHeartbeatAt ? (
            <>
              <LocalTime iso={d.lastHeartbeatAt} />
              {d.heartbeat?.version ? ` · runtime ${d.heartbeat.version}` : ""}
              {d.heartbeat?.instanceId ? ` · ${d.heartbeat.instanceId}` : ""}
              {d.heartbeat?.ready === false ? " · not ready" : ""}
            </>
          ) : (
            "none yet"
          )}
        </p>
      </section>

      <KeysPanel deploymentId={d.id} keys={d.keys} canChange={canChange && live} />

      <section className="card section">
        <h2>Usage (last 30 days)</h2>
        {d.usage.length === 0 ? (
          <p className="empty">No traffic reported yet. Agents report counts every minute: never prompts or replies.</p>
        ) : (
          <div className="table-card">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Day (UTC)</th>
                  <th scope="col">Requests</th>
                  <th scope="col">Errors</th>
                  <th scope="col">Tokens in / out</th>
                  <th scope="col">p95</th>
                </tr>
              </thead>
              <tbody>
                {d.usage.map((u) => (
                  <tr key={u.day}>
                    <td className="mono">{u.day}</td>
                    <td>{u.requests.toLocaleString("en")}</td>
                    <td>{u.errors.toLocaleString("en")}</td>
                    <td>
                      {u.tokensIn.toLocaleString("en")} / {u.tokensOut.toLocaleString("en")}
                    </td>
                    <td>{u.p95Ms == null ? "over 60 s" : `≤ ${u.p95Ms.toLocaleString("en")} ms`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card section">
        <h2>Events</h2>
        {d.events.length === 0 ? <p className="empty">No events yet.</p> : null}
        <ul className="events">
          {d.events.map((e, i) => (
            <li key={i}>
              <span className="muted small">
                <LocalTime iso={e.at} />
              </span>{" "}
              <strong>{e.kind.replaceAll("_", " ")}</strong>
              {e.message ? ` ${e.message}` : ""}
              {e.actor ? <span className="muted"> · {e.actor}</span> : null}
            </li>
          ))}
        </ul>
      </section>

      {canChange && live ? <DestroyButton deploymentId={d.id} name={d.slug} /> : null}
    </main>
  );
}
