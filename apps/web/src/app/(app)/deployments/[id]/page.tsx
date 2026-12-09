import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import { statusPill, type DeploymentDetail } from "@/lib/deploy-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import {
  Breadcrumb,
  BreadcrumbItem,
  CodeSnippet,
  StatusTag,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/carbon";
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
        <Alert>Couldn&apos;t load this deployment: {res.message}</Alert>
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
      <Breadcrumb className="crumbs">
        <BreadcrumbItem>
          <Link href="/deployments">Deployments</Link>
        </BreadcrumbItem>
        <BreadcrumbItem>
          <Link href={`/harnesses/${d.harnessId}`}>{d.harnessName}</Link>
        </BreadcrumbItem>
      </Breadcrumb>
      <h1 className="page-title">
        {d.harnessName} <StatusTag tone="muted">{d.environment}</StatusTag>{" "}
        <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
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
          <CodeSnippet type="multi" feedback="Copied" className="verify-snippet">{`aws secretsmanager put-secret-value --region ${d.region} \\
  --secret-id ${secretName} \\
  --secret-string '${secretExample}'`}</CodeSnippet>
          <p className="muted small">
            The agent picks it up within 5 minutes.{" "}
            {d.heartbeat?.ready === false ? "Right now it reports not ready, most likely because a key is missing." : null}
          </p>
        </section>
      ) : null}

      <section className="card section">
        <h2>Endpoint</h2>
        {d.endpointUrl ? (
          <CodeSnippet type="single" feedback="Copied" className="verify-snippet">
            {d.endpointUrl}
          </CodeSnippet>
        ) : null}
        {d.status === "active" ? (
          <CodeSnippet type="multi" feedback="Copied" className="verify-snippet">{`curl ${d.endpointUrl}/chat/completions \\\n  -H "Authorization: Bearer $OPENHARNESS_API_KEY" -H "Content-Type: application/json" \\\n  -d '{"model":"agent","messages":[{"role":"user","content":"hi"}]}'`}</CodeSnippet>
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
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeader>Day (UTC)</TableHeader>
                  <TableHeader>Requests</TableHeader>
                  <TableHeader>Errors</TableHeader>
                  <TableHeader>Tokens in / out</TableHeader>
                  <TableHeader>p95</TableHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {d.usage.map((u) => (
                  <TableRow key={u.day}>
                    <TableCell className="mono">{u.day}</TableCell>
                    <TableCell>{u.requests.toLocaleString("en")}</TableCell>
                    <TableCell>{u.errors.toLocaleString("en")}</TableCell>
                    <TableCell>
                      {u.tokensIn.toLocaleString("en")} / {u.tokensOut.toLocaleString("en")}
                    </TableCell>
                    <TableCell>{u.p95Ms == null ? "over 60 s" : `≤ ${u.p95Ms.toLocaleString("en")} ms`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
