import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import type { Connection } from "@/lib/deploy-types";
import { can, requireOrg } from "@/lib/session";
import { ConnectionCard, NewConnectionForm } from "./connections";

export const metadata: Metadata = { title: "Cloud connections" };

export default async function ConnectionsPage() {
  const { org, role } = await requireOrg();
  const res = await api<{ connections: Connection[]; issuer: string }>(`/v1/orgs/${org.id}/connections`);
  const canManage = can(role, { connection: ["manage"] });

  return (
    <main className="page">
      <p className="crumbs">
        <Link href="/deployments">Deployments</Link> /
      </p>
      <h1 className="page-title">Cloud connections</h1>
      <p className="page-sub">
        A connection lets OpenHarness deploy agents into one of your AWS accounts. You create a role there that trusts only
        5-minute tokens from OpenHarness for that connection, so no AWS keys are ever shared or stored.
      </p>
      {canManage ? <NewConnectionForm /> : null}
      {!res.ok ? (
        <p className="alert error">Couldn&apos;t load connections: {res.message}</p>
      ) : res.data.connections.length === 0 ? (
        <div className="card section">
          <h2>No connections yet</h2>
          <p>{canManage ? "Add your AWS account above." : "Ask an owner or admin of this organization to connect an AWS account."}</p>
        </div>
      ) : (
        res.data.connections.map((c) => <ConnectionCard key={c.id} connection={c} canManage={canManage} issuer={res.data.issuer} />)
      )}
    </main>
  );
}
