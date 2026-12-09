import type { Metadata } from "next";
import { api } from "@/lib/api";
import type { Connection } from "@/lib/deploy-types";
import { can, requireOrg } from "@/lib/session";
import { Alert } from "@/components/form";
import { Page, PageHeader, Panel } from "@/components/carbon";
import { ConnectionCard, NewConnectionForm } from "./connections";

export const metadata: Metadata = { title: "Cloud accounts" };

export default async function ConnectionsPage() {
  const { org, role } = await requireOrg();
  const res = await api<{ connections: Connection[]; issuer: string }>(`/v1/orgs/${org.id}/connections`);
  const canManage = can(role, { connection: ["manage"] });

  return (
    <Page>
      <PageHeader
        title="Cloud accounts"
        description="Your agents run in cloud accounts you own: AWS today, with Google Cloud and Azure coming soon. Each connection is a role that trusts only short-lived OpenHarness tokens (5 minutes, that connection only), so no cloud keys are ever shared or stored."
      />
      {canManage ? <NewConnectionForm /> : null}
      {!res.ok ? (
        <Alert>Couldn&apos;t load connections: {res.message}</Alert>
      ) : res.data.connections.length === 0 ? (
        <Panel
          title="No cloud accounts yet"
          description={
            canManage
              ? "Connect your AWS account above. It takes one CloudFormation stack."
              : "Ask an owner or admin of this organization to connect an AWS account."
          }
        />
      ) : (
        res.data.connections.map((c) => <ConnectionCard key={c.id} connection={c} canManage={canManage} issuer={res.data.issuer} />)
      )}
    </Page>
  );
}
