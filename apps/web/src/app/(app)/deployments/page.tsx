import type { Metadata } from "next";
import { api } from "@/lib/api";
import { statusPill, type Deployment } from "@/lib/deploy-types";
import { requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { Page, PageHeader, Panel, StatusTag, TableFrame, TextLink } from "@/components/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Deployments" };

export default async function DeploymentsPage() {
  const { org } = await requireOrg();
  const res = await api<{ deployments: Deployment[] }>(`/v1/orgs/${org.id}/deployments`);

  return (
    <Page>
      <PageHeader
        title="Deployments"
        description={
          <>
            {org.name}&apos;s agents, live in your own AWS, Google Cloud or Azure account behind HTTPS endpoints you control. Ship one from
            any harness page once you&apos;ve{" "}
            <TextLink href="/cloud-accounts">connected a cloud account</TextLink>
            .
          </>
        }
      />
      {!res.ok ? (
        <Alert>Couldn&apos;t load deployments: {res.message}</Alert>
      ) : res.data.deployments.length === 0 ? (
        <Panel
          title="Nothing deployed yet"
          description={
            <>
              Connect an AWS account, point a harness environment at a version, then use <strong>Deploy</strong> on the harness page.
            </>
          }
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
                    {d.statusMessage ? <div className="text-xs text-muted-foreground">{d.statusMessage}</div> : null}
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
