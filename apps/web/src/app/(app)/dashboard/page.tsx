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
import { LinkButton } from "@/components/carbon";
import { ProgressBar, StatusTag } from "@/components/carbon";

export const metadata: Metadata = { title: "Overview" };

const byNewest = <T,>(key: (t: T) => string | null) => (a: T, b: T) => (key(b) ?? "").localeCompare(key(a) ?? "");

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
    <main className="page wide dash">
      <header className="dash-head">
        <div>
          <p className="eyebrow">Overview</p>
          <h1 className="page-title">Hi, {firstName}</h1>
          <p className="page-sub">
            {ROLE_LABELS[role]} of <strong>{org.name}</strong>
          </p>
        </div>
        <div className="btn-row">
          {canConnect ? (
            <LinkButton kind="tertiary" href="/cloud-accounts">
              Connect cloud account
            </LinkButton>
          ) : null}
          {canWrite ? (
            <LinkButton href="/harnesses">New harness</LinkButton>
          ) : null}
        </div>
      </header>

      <section className="stats" aria-label="At a glance">
        <Stat href="/harnesses" label="Harnesses" value={harnesses?.length} note={`${inProduction} in production`} />
        <Stat
          href="/deployments"
          label="Live deployments"
          value={deployments ? live : undefined}
          note={failing ? `${failing} failing` : `${deployments?.length ?? 0} in total`}
          bad={failing > 0}
        />
        <Stat
          href="/cloud-accounts"
          label="Cloud accounts"
          value={connections?.length}
          note={connections && connections.length > verified ? `${connections.length - verified} not verified` : "AWS · Google Cloud · Azure"}
        />
        <Stat href="/settings/org" label="Members" value={members} note={canInvite ? "Invite your team" : org.name} />
      </section>

      {doneCount < steps.length ? (
        <section className="card section setup">
          <div className="setup-head">
            <h2>From spec to live endpoint</h2>
            <span className="muted small mono">
              {doneCount}/{steps.length}
            </span>
          </div>
          <ProgressBar
            className="setup-bar"
            label="From spec to live endpoint"
            hideLabel
            size="small"
            value={doneCount}
            max={steps.length}
          />
          <ol className="checklist">
            {steps.map((s) => (
              <li key={s.label} data-done={s.done || undefined}>
                <span className="check-box" aria-hidden="true" />
                {s.done ? (
                  <span>
                    {s.label}
                    <span className="sr-only"> (done)</span>
                  </span>
                ) : (
                  <Link href={s.href}>{s.label}</Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <div className="panels">
        <section className="card section panel">
          <div className="panel-head">
            <h2>Recent harnesses</h2>
            <Link href="/harnesses" className="small">
              All harnesses
            </Link>
          </div>
          {!harnesses ? (
            <Alert>Couldn&apos;t load harnesses.</Alert>
          ) : harnesses.length === 0 ? (
            <p className="empty">No harnesses yet. {canWrite ? "Your first agent starts here." : ""}</p>
          ) : (
            <ul className="rows">
              {[...harnesses]
                .sort(byNewest((h) => h.updatedAt))
                .slice(0, 5)
                .map((h) => (
                  <li key={h.id}>
                    <div>
                      <Link href={`/harnesses/${h.id}`} className="strong-link">
                        {h.name}
                      </Link>
                      <div className="muted small">
                        <LocalTime iso={h.updatedAt} />
                      </div>
                    </div>
                    <span className="env-badges">
                      {h.latestVersion ? <span className="mono small">v{h.latestVersion}</span> : <span className="muted small">draft</span>}
                      {ENVIRONMENTS.filter((e) => h.environments[e]).map((e) => (
                        <StatusTag key={e} tone="muted">
                          {e}
                        </StatusTag>
                      ))}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </section>

        <section className="card section panel">
          <div className="panel-head">
            <h2>Deployments</h2>
            <Link href="/deployments" className="small">
              All deployments
            </Link>
          </div>
          {!deployments ? (
            <Alert>Couldn&apos;t load deployments.</Alert>
          ) : deployments.length === 0 ? (
            <p className="empty">
              Nothing deployed yet.{" "}
              {verified ? "Deploy from a harness page." : <Link href="/cloud-accounts">Connect a cloud account first.</Link>}
            </p>
          ) : (
            <ul className="rows">
              {[...deployments]
                .sort(byNewest((d) => d.lastHeartbeatAt))
                .slice(0, 5)
                .map((d) => (
                  <li key={d.id}>
                    <div>
                      <Link href={`/deployments/${d.id}`} className="strong-link">
                        {d.harnessName}
                      </Link>
                      <div className="muted small">
                        {d.environment} v{d.version} · {d.connectionName} · {d.region}
                      </div>
                    </div>
                    <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                  </li>
                ))}
            </ul>
          )}
        </section>

        <section className="card section panel">
          <div className="panel-head">
            <h2>Cloud accounts</h2>
            <Link href="/cloud-accounts" className="small">
              Manage
            </Link>
          </div>
          {!connections ? (
            <Alert>Couldn&apos;t load cloud accounts.</Alert>
          ) : connections.length === 0 ? (
            <p className="empty">
              No cloud accounts yet. {canConnect ? "Connect an AWS account; no keys are shared." : "Ask an owner or admin to connect one."}
            </p>
          ) : (
            <ul className="rows">
              {connections.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <div>
                    <strong>{c.name}</strong>
                    <div className="muted small mono">
                      AWS {c.accountId} · {c.defaultRegion}
                    </div>
                  </div>
                  <StatusTag tone={c.status === "verified" ? "ok" : c.status === "failed" ? "bad" : "muted"}>{c.status}</StatusTag>
                </li>
              ))}
            </ul>
          )}
        </section>

        {canAudit ? (
          <section className="card section panel">
            <div className="panel-head">
              <h2>Recent activity</h2>
              <Link href="/settings/org/audit" className="small">
                Audit log
              </Link>
            </div>
            {!events ? (
              <Alert>Couldn&apos;t load activity.</Alert>
            ) : events.length === 0 ? (
              <p className="empty">Nothing yet.</p>
            ) : (
              <ul className="rows activity">
                {events.map((e) => (
                  <li key={e.id}>
                    <div>
                      <span>{describeAudit(e)}</span>
                      <div className="muted small">
                        {e.actorName ?? "Deleted user"} · <LocalTime iso={new Date(e.at).toISOString()} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </main>
  );
}

function Stat({ href, label, value, note, bad }: { href: string; label: string; value?: number; note: string; bad?: boolean }) {
  return (
    <Link className="card stat" href={href}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value ?? "–"}</span>
      <span className={`stat-note${bad ? " bad" : ""}`}>{note}</span>
    </Link>
  );
}
