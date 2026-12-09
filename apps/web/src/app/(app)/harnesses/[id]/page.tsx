import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import { ENVIRONMENTS, type BuildRecord, type HarnessDetail } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import type { Connection, Deployment } from "@/lib/deploy-types";
import { Alert } from "@/components/form";
import {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  LinkButton,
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
import { BuildsPanel } from "./builds";
import { DeployPanel } from "./deploy";
import { DangerZone, DetailsForm, EnvironmentsPanel, SaveVersionForm, VersionActions } from "./controls";

export const metadata: Metadata = { title: "Harness" };

export default async function HarnessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { org, role } = await requireOrg();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [res, builds, deployments, connections] = await Promise.all([
    api<HarnessDetail>(`/v1/orgs/${org.id}/harnesses/${id}`),
    api<{ builds: BuildRecord[] }>(`/v1/orgs/${org.id}/harnesses/${id}/builds`),
    api<{ deployments: Deployment[] }>(`/v1/orgs/${org.id}/harnesses/${id}/deployments`),
    api<{ connections: Connection[] }>(`/v1/orgs/${org.id}/connections`),
  ]);
  if (!res.ok && res.status === 404) notFound();
  if (!res.ok) {
    return (
      <Page>
        <Alert>Couldn&apos;t load this harness: {res.message}</Alert>
      </Page>
    );
  }
  const h = res.data;
  const canWrite = can(role, { harness: ["write"] });
  const canProd = can(role, { deployment: ["deployProduction"] });
  const canBuild = can(role, { harness: ["build"] });
  const latest = h.versions[0];

  return (
    <Page>
      <PageHeader
        breadcrumb={
          <Breadcrumb>
            <BreadcrumbItem>
              <Link href="/harnesses">Harnesses</Link>
            </BreadcrumbItem>
          </Breadcrumb>
        }
        title={h.name}
        description={h.description || undefined}
        actions={
          <>
            <LinkButton href={`/harnesses/${h.id}/edit`}>{canWrite ? "Edit" : "View"}</LinkButton>
            <Button kind="tertiary" href={`/api/app/harnesses/${h.id}/spec`}>
              Download draft spec
            </Button>
            {latest ? (
              <LinkButton kind="tertiary" href={`/harnesses/${h.id}/compare?from=${latest.number}&to=draft`}>
                Changes since v{latest.number}
              </LinkButton>
            ) : null}
          </>
        }
      />

      <Panel
        title="Draft"
        description={
          <>
            Revision {h.revision}, saved <LocalTime iso={h.updatedAt} />
            {h.updatedBy ? ` by ${h.updatedBy}` : ""}. The editor autosaves here; a version freezes it.
          </>
        }
      >
        {canWrite ? <SaveVersionForm id={h.id} /> : null}
      </Panel>

      <Panel title="Versions">
        {h.versions.length === 0 ? (
          <p className="cds--type-body-long-01">No versions yet. Save one when the draft is ready.</p>
        ) : (
          <TableContainer>
            <Table aria-label="Versions">
              <TableHead>
                <TableRow>
                  <TableHeader>Version</TableHeader>
                  <TableHeader>Message</TableHeader>
                  <TableHeader>Saved</TableHeader>
                  <TableHeader>
                    <span className="cds--visually-hidden">Actions</span>
                  </TableHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {h.versions.map((v) => (
                  <TableRow key={v.number}>
                    <TableCell>
                      <Stack orientation="horizontal" gap={3}>
                        <span className="cds--type-code-01">v{v.number}</span>
                        {ENVIRONMENTS.filter((e) => h.environments[e] === v.number).map((e) => (
                          <StatusTag key={e} tone="muted">
                            {e}
                          </StatusTag>
                        ))}
                      </Stack>
                      <div className="cds--type-label-01" title={v.sha256}>
                        {v.sha256.slice(0, 12)}
                      </div>
                    </TableCell>
                    <TableCell>{v.message || <span className="cds--type-label-01">No message</span>}</TableCell>
                    <TableCell>
                      <LocalTime iso={v.createdAt} />
                      {v.createdBy ? ` · ${v.createdBy}` : ""}
                    </TableCell>
                    <TableCell>
                      <VersionActions id={h.id} version={v.number} previous={v.number > 1 ? v.number - 1 : undefined} canWrite={canWrite} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Panel>

      <EnvironmentsPanel
        id={h.id}
        versions={h.versions.map((v) => v.number)}
        current={h.environmentList.map((e) => ({ ...e }))}
        canWrite={canWrite}
        canProd={canProd}
      />

      <DeployPanel
        harnessId={h.id}
        environments={h.environments}
        deployments={deployments.ok ? deployments.data.deployments : []}
        connections={connections.ok ? connections.data.connections : []}
        canDeploy={can(role, { deployment: ["deploy"] })}
        canProd={canProd}
      />

      <BuildsPanel id={h.id} versions={h.versions.map((v) => v.number)} builds={builds.ok ? builds.data.builds : []} canBuild={canBuild} />

      {canWrite ? (
        <>
          <DetailsForm id={h.id} name={h.name} description={h.description} />
          <DangerZone id={h.id} name={h.name} />
        </>
      ) : null}
    </Page>
  );
}
