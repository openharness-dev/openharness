import type { Metadata } from "next";
import { count, eq } from "drizzle-orm";
import { db } from "@/db";
import { member } from "@/db/schema";
import { api } from "@/lib/api";
import { describeAudit, type AuditEvent } from "@/lib/audit-labels";
import { statusPill, type Connection, type Deployment } from "@/lib/deploy-types";
import { ENVIRONMENTS, type HarnessSummary } from "@/lib/harness-types";
import { ROLE_LABELS } from "@/lib/permissions";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { LinkButton, Page, PageHeader, Panel, StatusTag, TableFrame, TextLink } from "@/components/page";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { SetupChecklist } from "./setup-checklist";
import { StatTile } from "./stat-tile";

export const metadata: Metadata = { title: "Overview" };

const byNewest =
  <T,>(key: (t: T) => string | null) =>
  (a: T, b: T) =>
    (key(b) ?? "").localeCompare(key(a) ?? "");

export default async function Dashboard() {
  const { user, org, role } = await requireOrg();
  const canAudit = can(role, { audit: ["read"] });
  const [[{ members }], harnessesRes, deploymentsRes, connectionsRes, auditRes] = await Promise.all([
    db().select({ members: count() }).from(member).where(eq(member.organizationId, org.id)),
    api<{ harnesses: HarnessSummary[] }>(`/v1/orgs/${org.id}/harnesses`),
    api<{ deployments: Deployment[] }>(`/v1/orgs/${org.id}/deployments`),
    api<{ connections: Connection[] }>(`/v1/orgs/${org.id}/connections`),
    canAudit ? api<{ events: AuditEvent[] }>(`/v1/orgs/${org.id}/audit-events?limit=6`) : null,
  ]);

  const harnesses = harnessesRes.ok ? harnessesRes.data.harnesses : null;
  const deployments = deploymentsRes.ok ? deploymentsRes.data.deployments.filter((d) => d.status !== "destroyed") : null;
  const connections = connectionsRes.ok ? connectionsRes.data.connections : null;
  const events = auditRes?.ok ? auditRes.data.events : null;

  const live = deployments?.filter((d) => d.status === "active").length ?? 0;
  const failing = deployments?.filter((d) => d.status === "failed").length ?? 0;
  const verified = connections?.filter((c) => c.status === "verified").length ?? 0;
  const inProduction = harnesses?.filter((h) => h.environments.production).length ?? 0;

  const canWrite = can(role, { harness: ["write"] });
  const canConnect = can(role, { connection: ["manage"] });
  const canInvite = can(role, { invitation: ["create"] });

  const steps = [
    { done: (harnesses?.length ?? 0) > 0, label: "Create a harness", href: "/harnesses" },
    { done: harnesses?.some((h) => h.latestVersion) ?? false, label: "Save a version", href: "/harnesses" },
    { done: verified > 0, label: "Connect a cloud account", href: "/cloud-accounts" },
    { done: (deployments?.length ?? 0) > 0, label: "Deploy an agent", href: "/deployments" },
    ...(canInvite ? [{ done: members > 1, label: "Invite your team", href: "/settings/org" }] : []),
    { done: Boolean(user.twoFactorEnabled), label: "Turn on two-factor", href: "/settings/account" },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const firstName = (user.name || user.email).split(/\s|@/)[0];

  return (
    <Page>
      <PageHeader
        eyebrow="Overview"
        title={`Hi, ${firstName}`}
        description={
          <>
            {ROLE_LABELS[role]} of <strong>{org.name}</strong>
          </>
        }
        actions={
          canConnect || canWrite ? (
            <>
              {canConnect ? (
                <LinkButton variant="outline" href="/cloud-accounts">
                  Connect cloud account
                </LinkButton>
              ) : null}
              {canWrite ? <LinkButton href="/harnesses">New harness</LinkButton> : null}
            </>
          ) : undefined
        }
      />

      <section aria-label="At a glance" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile href="/harnesses" label="Harnesses" value={harnesses?.length} note={`${inProduction} in production`} />
        <StatTile
          href="/deployments"
          label="Live deployments"
          value={deployments ? live : undefined}
          note={failing ? `${failing} failing` : `${deployments?.length ?? 0} in total`}
          bad={failing > 0}
        />
        <StatTile
          href="/cloud-accounts"
          label="Cloud accounts"
          value={connections?.length}
          note={
            connections && connections.length > verified
              ? `${connections.length - verified} not verified`
              : "AWS · Google Cloud · Azure"
          }
        />
        <StatTile href="/settings/org" label="Members" value={members} note={canInvite ? "Invite your team" : org.name} />
      </section>

      {doneCount < steps.length ? (
        <Panel title="From spec to live endpoint">
          <div className="flex flex-col gap-2">
            <Progress value={(doneCount / steps.length) * 100} aria-label="From spec to live endpoint" />
            <p className="text-xs text-muted-foreground">{`${doneCount}/${steps.length}`}</p>
          </div>
          <SetupChecklist steps={steps} />
        </Panel>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <Panel
            title="Recent harnesses"
            actions={
              <LinkButton variant="outline" size="sm" href="/harnesses">
                All harnesses
              </LinkButton>
            }
          >
            {!harnesses ? (
              <Alert>Couldn&apos;t load harnesses.</Alert>
            ) : harnesses.length === 0 ? (
              <p>No harnesses yet. {canWrite ? "Your first agent starts here." : ""}</p>
            ) : (
              <TableFrame>
                <Table aria-label="Recent harnesses">
                  <TableBody>
                    {[...harnesses]
                      .sort(byNewest((h) => h.updatedAt))
                      .slice(0, 5)
                      .map((h) => (
                        <TableRow key={h.id}>
                          <TableCell className="w-full">
                            <TextLink href={`/harnesses/${h.id}`}>{h.name}</TextLink>
                            <div className="mt-1 text-xs text-muted-foreground">
                              <LocalTime iso={h.updatedAt} />
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              {h.latestVersion ? (
                                <span className="font-mono text-xs">v{h.latestVersion}</span>
                              ) : (
                                <span className="text-xs text-muted-foreground">draft</span>
                              )}
                              {ENVIRONMENTS.filter((e) => h.environments[e]).map((e) => (
                                <StatusTag key={e} tone="muted">
                                  {e}
                                </StatusTag>
                              ))}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </TableFrame>
            )}
          </Panel>

          <Panel
            title="Cloud accounts"
            actions={
              <LinkButton variant="outline" size="sm" href="/cloud-accounts">
                Manage
              </LinkButton>
            }
          >
            {!connections ? (
              <Alert>Couldn&apos;t load cloud accounts.</Alert>
            ) : connections.length === 0 ? (
              <p>
                No cloud accounts yet.{" "}
                {canConnect ? "Connect an AWS account; no keys are shared." : "Ask an owner or admin to connect one."}
              </p>
            ) : (
              <TableFrame>
                <Table aria-label="Cloud accounts">
                  <TableBody>
                    {connections.slice(0, 5).map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="w-full">
                          <strong>{c.name}</strong>
                          <div className="mt-1 font-mono text-xs text-muted-foreground">
                            AWS {c.accountId} · {c.defaultRegion}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <StatusTag tone={c.status === "verified" ? "ok" : c.status === "failed" ? "bad" : "muted"}>{c.status}</StatusTag>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableFrame>
            )}
          </Panel>
        </div>

        <div className="flex flex-col gap-6">
          <Panel
            title="Deployments"
            actions={
              <LinkButton variant="outline" size="sm" href="/deployments">
                All deployments
              </LinkButton>
            }
          >
            {!deployments ? (
              <Alert>Couldn&apos;t load deployments.</Alert>
            ) : deployments.length === 0 ? (
              <p>
                Nothing deployed yet.{" "}
                {verified ? <TextLink href="/deployments/new">Create a deployment.</TextLink> : <TextLink href="/cloud-accounts">Connect a cloud account first.</TextLink>}
              </p>
            ) : (
              <TableFrame>
                <Table aria-label="Deployments">
                  <TableBody>
                    {[...deployments]
                      .sort(byNewest((d) => d.lastHeartbeatAt))
                      .slice(0, 5)
                      .map((d) => (
                        <TableRow key={d.id}>
                          <TableCell className="w-full">
                            <TextLink href={`/deployments/${d.id}`}>{d.harnessName}</TextLink>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {d.environment} v{d.version} · {d.connectionName} · {d.region}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </TableFrame>
            )}
          </Panel>

          {canAudit ? (
            <Panel
              title="Recent activity"
              actions={
                <LinkButton variant="outline" size="sm" href="/settings/org/audit">
                  Audit log
                </LinkButton>
              }
            >
              {!events ? (
                <Alert>Couldn&apos;t load activity.</Alert>
              ) : events.length === 0 ? (
                <p>Nothing yet.</p>
              ) : (
                <TableFrame>
                  <Table aria-label="Recent activity">
                    <TableBody>
                      {events.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="w-full">
                            {describeAudit(e)}
                            <div className="mt-1 text-xs text-muted-foreground">
                              {e.actorName ?? "Deleted user"} · <LocalTime iso={new Date(e.at).toISOString()} />
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableFrame>
              )}
            </Panel>
          ) : null}
        </div>
      </div>
    </Page>
  );
}
