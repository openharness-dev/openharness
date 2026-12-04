import type { Metadata } from "next";
import Link from "next/link";
import { count, eq } from "drizzle-orm";
import { db } from "@/db";
import { member } from "@/db/schema";
import { ROLE_LABELS } from "@/lib/permissions";
import { can, requireOrg } from "@/lib/session";

export const metadata: Metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const { user, org, role } = await requireOrg();
  const [{ members }] = await db().select({ members: count() }).from(member).where(eq(member.organizationId, org.id));
  const firstName = (user.name || user.email).split(/\s|@/)[0];
  return (
    <main className="page">
      <h1 className="page-title">Hi, {firstName}</h1>
      <p className="page-sub">
        You&apos;re in <strong>{org.name}</strong> as {ROLE_LABELS[role]}.
      </p>
      <div className="tiles">
        <Link className="card tile" href="/harnesses">
          <h3>Harnesses</h3>
          <p>Saved agents with versions, diffs and dev, staging and production environments.</p>
        </Link>
        <Link className="card tile" href="/deployments">
          <h3>Deployments</h3>
          <p>Agents running in your own cloud accounts, with their endpoints, keys and usage.</p>
        </Link>
        <Link className="card tile" href="/settings/org">
          <h3>Members</h3>
          <p>
            {members} {members === 1 ? "person" : "people"} in this organization
            {can(role, { invitation: ["create"] }) ? ". Invite your team." : "."}
          </p>
        </Link>
        {can(role, { audit: ["read"] }) ? (
          <Link className="card tile" href="/settings/org/audit">
            <h3>Audit log</h3>
            <p>Who changed what in this organization, and when.</p>
          </Link>
        ) : null}
        <Link className="card tile" href="/settings/account">
          <h3>Security</h3>
          <p>{user.twoFactorEnabled ? "Two-factor is on." : "Turn on two-factor and add a passkey."}</p>
        </Link>
      </div>
    </main>
  );
}
