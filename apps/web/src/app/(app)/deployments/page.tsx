import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import { statusPill, type Deployment } from "@/lib/deploy-types";
import { requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import {
  Page,
  PageHeader,
  Panel,
  Stack,
  StatusTag,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/carbon";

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
            <Link href="/cloud-accounts" className="cds--link">
              connected a cloud account
            </Link>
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
        <TableContainer>
          <Table aria-label="Deployments">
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
                    <Stack orientation="horizontal" gap={3}>
                      <Link href={`/deployments/${d.id}`} className="cds--link">
                        {d.harnessName}
                      </Link>
                      <StatusTag tone="muted">
                        {d.environment} v{d.version}
                      </StatusTag>
                    </Stack>
                    <div className="cds--type-code-01">{d.slug}</div>
                  </TableCell>
                  <TableCell>
                    <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                    {d.statusMessage ? <div className="cds--type-label-01">{d.statusMessage}</div> : null}
                  </TableCell>
                  <TableCell>
                    {d.connectionName} · {d.region} · {d.instanceType}
                  </TableCell>
                  <TableCell>{d.lastHeartbeatAt ? <LocalTime iso={d.lastHeartbeatAt} /> : "never"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Page>
  );
}
