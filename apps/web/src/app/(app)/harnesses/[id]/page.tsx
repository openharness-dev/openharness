import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import { ENVIRONMENTS, type BuildRecord, type HarnessDetail } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import type { Connection, Deployment } from "@/lib/deploy-types";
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
      <main className="page">
        <p className="alert error">Couldn&apos;t load this harness: {res.message}</p>
      </main>
    );
  }
  const h = res.data;
  const canWrite = can(role, { harness: ["write"] });
  const canProd = can(role, { deployment: ["deployProduction"] });
  const canBuild = can(role, { harness: ["build"] });
  const latest = h.versions[0];

  return (
    <main className="page">
      <p className="crumbs">
        <Link href="/harnesses">Harnesses</Link> /
      </p>
      <h1 className="page-title">{h.name}</h1>
      {h.description ? <p className="page-sub">{h.description}</p> : <p className="page-sub" />}

      <div className="btn-row">
        <Link className="btn" href={`/harnesses/${h.id}/edit`}>
          {canWrite ? "Edit" : "View"}
        </Link>
        <a className="btn secondary" href={`/api/app/harnesses/${h.id}/spec`}>
          Download draft spec
        </a>
        {latest ? (
          <Link className="btn secondary" href={`/harnesses/${h.id}/compare?from=${latest.number}&to=draft`}>
            Changes since v{latest.number}
          </Link>
        ) : null}
      </div>

      <section className="card section">
        <h2>Draft</h2>
        <p>
          Revision {h.revision}, saved <LocalTime iso={h.updatedAt} />
          {h.updatedBy ? ` by ${h.updatedBy}` : ""}. The editor autosaves here; a version freezes it.
        </p>
        {canWrite ? <SaveVersionForm id={h.id} /> : null}
      </section>

      <section className="card section">
        <h2>Versions</h2>
        {h.versions.length === 0 ? (
          <p className="empty">No versions yet. Save one when the draft is ready.</p>
        ) : (
          <div className="table-card">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">Message</th>
                  <th scope="col">Saved</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {h.versions.map((v) => (
                  <tr key={v.number}>
                    <td className="mono">
                      v{v.number}{" "}
                      {ENVIRONMENTS.filter((e) => h.environments[e] === v.number).map((e) => (
                        <span key={e} className="pill muted">
                          {e}
                        </span>
                      ))}
                      <div className="muted small" title={v.sha256}>
                        {v.sha256.slice(0, 12)}
                      </div>
                    </td>
                    <td>{v.message || <span className="muted">No message</span>}</td>
                    <td className="muted">
                      <LocalTime iso={v.createdAt} />
                      {v.createdBy ? ` · ${v.createdBy}` : ""}
                    </td>
                    <td className="actions">
                      <VersionActions id={h.id} version={v.number} previous={v.number > 1 ? v.number - 1 : undefined} canWrite={canWrite} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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

      <BuildsPanel
        id={h.id}
        versions={h.versions.map((v) => v.number)}
        builds={builds.ok ? builds.data.builds : []}
        canBuild={canBuild}
      />

      {canWrite ? (
        <>
          <DetailsForm id={h.id} name={h.name} description={h.description} />
          <DangerZone id={h.id} name={h.name} />
        </>
      ) : null}
    </main>
  );
}
