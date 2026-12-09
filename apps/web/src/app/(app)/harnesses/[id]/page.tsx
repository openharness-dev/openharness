import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import { ENVIRONMENTS, type BuildRecord, type HarnessDetail } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import type { Connection, Deployment } from "@/lib/deploy-types";
import { Alert } from "@/components/form";
import { LinkButton, Page, PageHeader, Panel, StatusTag, TableFrame } from "@/components/page";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href="/harnesses">Harnesses</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        title={h.name}
        description={h.description || undefined}
        actions={
          <>
            <LinkButton href={`/harnesses/${h.id}/edit`}>{canWrite ? "Edit" : "View"}</LinkButton>
            <Button asChild variant="outline">
              <a href={`/api/app/harnesses/${h.id}/spec`}>Download draft spec</a>
            </Button>
            {latest ? (
              <LinkButton variant="outline" href={`/harnesses/${h.id}/compare?from=${latest.number}&to=draft`}>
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
          <p>No versions yet. Save one when the draft is ready.</p>
        ) : (
          <TableFrame>
            <Table aria-label="Versions">
              <TableHeader>
                <TableRow>
                  <TableHead>Version</TableHead>
                  <TableHead>Message</TableHead>
                  <TableHead>Saved</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {h.versions.map((v) => (
                  <TableRow key={v.number}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs">v{v.number}</span>
                        {ENVIRONMENTS.filter((e) => h.environments[e] === v.number).map((e) => (
                          <StatusTag key={e} tone="muted">
                            {e}
                          </StatusTag>
                        ))}
                      </div>
                      <div className="text-xs text-muted-foreground" title={v.sha256}>
                        {v.sha256.slice(0, 12)}
                      </div>
                    </TableCell>
                    <TableCell>{v.message || <span className="text-xs text-muted-foreground">No message</span>}</TableCell>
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
          </TableFrame>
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
