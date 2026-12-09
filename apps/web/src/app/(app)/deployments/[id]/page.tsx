import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import { statusPill, type DeploymentDetail } from "@/lib/deploy-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { CodeBlock } from "@/components/code-block";
import { Page, PageHeader, Panel, StatusTag, TableFrame } from "@/components/page";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
      <Page>
        <Alert>Couldn&apos;t load this deployment: {res.message}</Alert>
      </Page>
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
    <Page>
      <PageHeader
        breadcrumb={
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href="/deployments">Deployments</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href={`/harnesses/${d.harnessId}`}>{d.harnessName}</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        title={
          <>
            {d.harnessName} <StatusTag tone="muted">{d.environment}</StatusTag>{" "}
            <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
          </>
        }
        description={
          <>
            v{d.version} on {d.instanceType} in {d.region} ({d.connectionName})
            {d.statusMessage && d.status !== "failed" ? ` · ${d.statusMessage}` : ""}
          </>
        }
      />

      {changing ? <AutoRefresh /> : null}
      {d.status === "failed" && canChange ? (
        <Panel title="Deployment failed" description={d.statusMessage}>
          <p className="text-xs text-muted-foreground">
            Every step is safe to repeat: Retry continues from whatever already exists in your account.
          </p>
          <RetryButton deploymentId={d.id} />
        </Panel>
      ) : null}

      {secretName && needed.length && live ? (
        <Panel
          title="Your model keys"
          description={
            <>
              The agent reads {needed.join(", ")} from the secret <code className="font-mono text-xs">{secretName}</code> in your AWS
              account ({d.region}). OpenHarness created it empty and never reads it. Set the value{needed.length > 1 ? "s" : ""} in the AWS
              console (Secrets Manager → {secretName} → Retrieve secret value → Edit), or:
            </>
          }
        >
          <CodeBlock>{`aws secretsmanager put-secret-value --region ${d.region} \\
  --secret-id ${secretName} \\
  --secret-string '${secretExample}'`}</CodeBlock>
          <p className="text-xs text-muted-foreground">
            The agent picks it up within 5 minutes.{" "}
            {d.heartbeat?.ready === false ? "Right now it reports not ready, most likely because a key is missing." : null}
          </p>
        </Panel>
      ) : null}

      <Panel title="Endpoint">
        {d.endpointUrl ? (
          <CodeBlock>{d.endpointUrl}</CodeBlock>
        ) : null}
        {d.status === "active" ? (
          <CodeBlock>{`curl ${d.endpointUrl}/chat/completions \\\n  -H "Authorization: Bearer $OPENHARNESS_API_KEY" -H "Content-Type: application/json" \\\n  -d '{"model":"agent","messages":[{"role":"user","content":"hi"}]}'`}</CodeBlock>
        ) : (
          <p>
            {d.status === "pending" || d.status === "provisioning"
              ? "Serves requests once the deployment is active."
              : d.status === "failed"
                ? "Not serving: the deployment failed (see Events)."
                : "Not serving."}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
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
      </Panel>

      <KeysPanel deploymentId={d.id} keys={d.keys} canChange={canChange && live} />

      <Panel title="Usage (last 30 days)">
        {d.usage.length === 0 ? (
          <p>No traffic reported yet. Agents report counts every minute: never prompts or replies.</p>
        ) : (
          <TableFrame>
            <Table aria-label="Usage (last 30 days)">
              <TableHeader>
                <TableRow>
                  <TableHead>Day (UTC)</TableHead>
                  <TableHead>Requests</TableHead>
                  <TableHead>Errors</TableHead>
                  <TableHead>Tokens in / out</TableHead>
                  <TableHead>p95</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.usage.map((u) => (
                  <TableRow key={u.day}>
                    <TableCell>
                      <span className="font-mono text-xs">{u.day}</span>
                    </TableCell>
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
          </TableFrame>
        )}
      </Panel>

      <Panel title="Events">
        {d.events.length === 0 ? (
          <p>No events yet.</p>
        ) : (
          <TableFrame>
            <Table aria-label="Events">
              <TableBody>
                {d.events.map((e, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      <span className="text-xs text-muted-foreground">
                        <LocalTime iso={e.at} />
                      </span>
                    </TableCell>
                    <TableCell>
                      <strong>{e.kind.replaceAll("_", " ")}</strong>
                      {e.message ? ` ${e.message}` : ""}
                      {e.actor ? <span className="text-xs text-muted-foreground"> · {e.actor}</span> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableFrame>
        )}
      </Panel>

      {canChange && live ? <DestroyButton deploymentId={d.id} name={d.slug} /> : null}
    </Page>
  );
}
