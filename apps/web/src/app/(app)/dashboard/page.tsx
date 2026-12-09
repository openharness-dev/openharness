import type { Metadata } from "next";
import Link from "next/link";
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
import {
  Column,
  Grid,
  LinkButton,
  Page,
  PageHeader,
  Panel,
  ProgressBar,
  Stack,
  StatusTag,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
} from "@/components/carbon";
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
                <LinkButton kind="tertiary" href="/cloud-accounts">
                  Connect cloud account
                </LinkButton>
              ) : null}
              {canWrite ? <LinkButton href="/harnesses">New harness</LinkButton> : null}
            </>
          ) : undefined
        }
      />

      <section aria-label="At a glance">
        <Grid narrow>
          <Column lg={4} md={4} sm={4}>
            <StatTile href="/harnesses" label="Harnesses" value={harnesses?.length} note={`${inProduction} in production`} />
          </Column>
          <Column lg={4} md={4} sm={4}>
            <StatTile
              href="/deployments"
              label="Live deployments"
              value={deployments ? live : undefined}
              note={failing ? `${failing} failing` : `${deployments?.length ?? 0} in total`}
              bad={failing > 0}
            />
          </Column>
          <Column lg={4} md={4} sm={4}>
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
          </Column>
          <Column lg={4} md={4} sm={4}>
            <StatTile href="/settings/org" label="Members" value={members} note={canInvite ? "Invite your team" : org.name} />
          </Column>
        </Grid>
      </section>

      {doneCount < steps.length ? (
        <Panel title="From spec to live endpoint">
          <ProgressBar
            label="From spec to live endpoint"
            hideLabel
            size="small"
            value={doneCount}
            max={steps.length}
            helperText={`${doneCount}/${steps.length}`}
          />
          <SetupChecklist steps={steps} />
        </Panel>
      ) : null}

      <Grid narrow>
        <Column lg={8} md={4} sm={4}>
          <Panel
            title="Recent harnesses"
            actions={
              <LinkButton kind="ghost" size="sm" href="/harnesses">
                All harnesses
              </LinkButton>
            }
          >
            {!harnesses ? (
              <Alert>Couldn&apos;t load harnesses.</Alert>
            ) : harnesses.length === 0 ? (
              <p className="cds--type-body-long-01">No harnesses yet. {canWrite ? "Your first agent starts here." : ""}</p>
            ) : (
              <TableContainer>
                <Table aria-label="Recent harnesses">
                  <TableBody>
                    {[...harnesses]
                      .sort(byNewest((h) => h.updatedAt))
                      .slice(0, 5)
                      .map((h) => (
                        <TableRow key={h.id}>
                          <TableCell>
                            <Link href={`/harnesses/${h.id}`} className="cds--link">
                              {h.name}
                            </Link>
                            <div className="cds--type-label-01">
                              <LocalTime iso={h.updatedAt} />
                            </div>
                          </TableCell>
                          <TableCell>
                            <Stack orientation="horizontal" gap={3}>
                              {h.latestVersion ? (
                                <span className="cds--type-code-01">v{h.latestVersion}</span>
                              ) : (
                                <span className="cds--type-label-01">draft</span>
                              )}
                              {ENVIRONMENTS.filter((e) => h.environments[e]).map((e) => (
                                <StatusTag key={e} tone="muted">
                                  {e}
                                </StatusTag>
                              ))}
                            </Stack>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Panel>
        </Column>

        <Column lg={8} md={4} sm={4}>
          <Panel
            title="Deployments"
            actions={
              <LinkButton kind="ghost" size="sm" href="/deployments">
                All deployments
              </LinkButton>
            }
          >
            {!deployments ? (
              <Alert>Couldn&apos;t load deployments.</Alert>
            ) : deployments.length === 0 ? (
              <p className="cds--type-body-long-01">
                Nothing deployed yet.{" "}
                {verified ? (
                  "Deploy from a harness page."
                ) : (
                  <Link href="/cloud-accounts" className="cds--link">
                    Connect a cloud account first.
                  </Link>
                )}
              </p>
            ) : (
              <TableContainer>
                <Table aria-label="Deployments">
                  <TableBody>
                    {[...deployments]
                      .sort(byNewest((d) => d.lastHeartbeatAt))
                      .slice(0, 5)
                      .map((d) => (
                        <TableRow key={d.id}>
                          <TableCell>
                            <Link href={`/deployments/${d.id}`} className="cds--link">
                              {d.harnessName}
                            </Link>
                            <div className="cds--type-label-01">
                              {d.environment} v{d.version} · {d.connectionName} · {d.region}
                            </div>
                          </TableCell>
                          <TableCell>
                            <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Panel>
        </Column>

        <Column lg={8} md={4} sm={4}>
          <Panel
            title="Cloud accounts"
            actions={
              <LinkButton kind="ghost" size="sm" href="/cloud-accounts">
                Manage
              </LinkButton>
            }
          >
            {!connections ? (
              <Alert>Couldn&apos;t load cloud accounts.</Alert>
            ) : connections.length === 0 ? (
              <p className="cds--type-body-long-01">
                No cloud accounts yet.{" "}
                {canConnect ? "Connect an AWS account; no keys are shared." : "Ask an owner or admin to connect one."}
              </p>
            ) : (
              <TableContainer>
                <Table aria-label="Cloud accounts">
                  <TableBody>
                    {connections.slice(0, 5).map((c) => (
                      <TableRow key={c.id}>
                        <TableCell>
                          <strong>{c.name}</strong>
                          <div className="cds--type-code-01">
                            AWS {c.accountId} · {c.defaultRegion}
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusTag tone={c.status === "verified" ? "ok" : c.status === "failed" ? "bad" : "muted"}>{c.status}</StatusTag>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Panel>
        </Column>

        {canAudit ? (
          <Column lg={8} md={4} sm={4}>
            <Panel
              title="Recent activity"
              actions={
                <LinkButton kind="ghost" size="sm" href="/settings/org/audit">
                  Audit log
                </LinkButton>
              }
            >
              {!events ? (
                <Alert>Couldn&apos;t load activity.</Alert>
              ) : events.length === 0 ? (
                <p className="cds--type-body-long-01">Nothing yet.</p>
              ) : (
                <TableContainer>
                  <Table aria-label="Recent activity">
                    <TableBody>
                      {events.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell>
                            {describeAudit(e)}
                            <div className="cds--type-label-01">
                              {e.actorName ?? "Deleted user"} · <LocalTime iso={new Date(e.at).toISOString()} />
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Panel>
          </Column>
        ) : null}
      </Grid>
    </Page>
  );
}
