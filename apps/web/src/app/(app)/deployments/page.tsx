import type { Metadata } from "next";
import { api } from "@/lib/api";
import { statusPill, type Deployment } from "@/lib/deploy-types";
import { can, requireOrg } from "@/lib/session";
import { explainFailure } from "@/lib/deploy-errors";
import { AutoRefresh } from "./[id]/controls";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { LinkButton, Page, PageHeader, Panel, StatusTag, TableFrame, TextLink } from "@/components/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Deployments" };

export default async function DeploymentsPage() {
  const { org, role } = await requireOrg();
  const canDeploy = can(role, { deployment: ["deploy"] });
  const res = await api<{ deployments: Deployment[] }>(`/v1/orgs/${org.id}/deployments`);
  const changing = res.ok && res.data.deployments.some((d) => ["pending", "provisioning", "destroying"].includes(d.status));

  return (
    <Page>
      <PageHeader
        title="Deployments"
        description={
          <>
            {org.name}&apos;s agents, live in your own AWS, Google Cloud or Azure account behind HTTPS endpoints you control. Deployments run in the{" "}
            <TextLink href="/cloud-accounts">cloud accounts</TextLink> you connect.
          </>
        }
        actions={canDeploy ? <LinkButton href="/deployments/new">New deployment</LinkButton> : undefined}
      />
      {changing ? <AutoRefresh /> : null}
      {!res.ok ? (
        <Alert>Couldn&apos;t load deployments: {res.message}</Alert>
      ) : res.data.deployments.length === 0 ? (
        <Panel
          title="Nothing deployed yet"
          description={
            <>
              Pick a harness, an environment and a cloud account, and OpenHarness sets up a server for it in your account.
            </>
          }
          actions={canDeploy ? <LinkButton href="/deployments/new">New deployment</LinkButton> : undefined}
        />
      ) : (
        <TableFrame>
          <Table aria-label="Deployments">
            <TableHeader>
              <TableRow>
                <TableHead>Harness</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Where</TableHead>
                <TableHead>Last heartbeat</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.deployments.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <TextLink href={`/deployments/${d.id}`}>{d.harnessName}</TextLink>
                      <StatusTag tone="muted">
                        {d.environment} v{d.version}
                      </StatusTag>
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">{d.slug}</div>
                  </TableCell>
                  <TableCell>
                    <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                    {d.status === "failed" ? (
                      <div className="mt-1 text-xs">
                        {explainFailure(d.statusMessage).title}.{" "}
                        <TextLink href={`/deployments/${d.id}`}>Details</TextLink>
                      </div>
                    ) : d.statusMessage ? (
                      <div className="mt-1 text-xs text-muted-foreground">{d.statusMessage}</div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {d.connectionName} · {d.region} · {d.instanceType}
                  </TableCell>
                  <TableCell>{d.lastHeartbeatAt ? <LocalTime iso={d.lastHeartbeatAt} /> : "never"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
      )}
    </Page>
  );
}
