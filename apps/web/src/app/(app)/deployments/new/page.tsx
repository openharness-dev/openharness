import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import type { Connection, Deployment } from "@/lib/deploy-types";
import type { HarnessSummary } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { Alert } from "@/components/form";
import { LinkButton, Page, PageHeader, Panel, TextLink } from "@/components/page";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList } from "@/components/ui/breadcrumb";
import { NewDeploymentForm } from "./form";

export const metadata: Metadata = { title: "New deployment" };

export default async function NewDeploymentPage({ searchParams }: { searchParams: Promise<{ harness?: string }> }) {
  const { harness } = await searchParams;
  const { org, role } = await requireOrg();
  const [harnesses, connections, deployments] = await Promise.all([
    api<{ harnesses: HarnessSummary[] }>(`/v1/orgs/${org.id}/harnesses`),
    api<{ connections: Connection[] }>(`/v1/orgs/${org.id}/connections`),
    api<{ deployments: Deployment[] }>(`/v1/orgs/${org.id}/deployments`),
  ]);
  const canDeploy = can(role, { deployment: ["deploy"] });
  const failed = [harnesses, connections, deployments].find((r) => !r.ok);
  const verified = connections.ok ? connections.data.connections.filter((c) => c.status === "verified") : [];
  const list = harnesses.ok ? harnesses.data.harnesses : [];

  let body;
  if (failed && !failed.ok) {
    body = <Alert>Couldn&apos;t load what you can deploy: {failed.message}</Alert>;
  } else if (!canDeploy) {
    body = <Alert kind="info">Your role can&apos;t create deployments. Ask an admin of {org.name}.</Alert>;
  } else if (verified.length === 0) {
    body = (
      <Panel title="Connect a cloud account first" description="Deployments run in your own AWS account. Connect one, then come back here.">
        <div>
          <LinkButton href="/cloud-accounts">Connect an AWS account</LinkButton>
        </div>
      </Panel>
    );
  } else if (!list.some((h) => h.latestVersion)) {
    body = (
      <Panel title="Save a harness version first" description="A deployment runs a saved version of a harness, not its draft.">
        <div>
          <LinkButton href="/harnesses">Go to harnesses</LinkButton>
        </div>
      </Panel>
    );
  } else {
    body = (
      <NewDeploymentForm
        harnesses={list}
        connections={verified}
        deployments={deployments.ok ? deployments.data.deployments : []}
        initialHarness={harness}
        canProd={can(role, { deployment: ["deployProduction"] })}
        canPromote={can(role, { harness: ["write"] })}
      />
    );
  }

  return (
    <Page narrow>
      <PageHeader
        breadcrumb={
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href="/deployments">Deployments</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        title="New deployment"
        description={
          <>
            Runs a saved harness version on a server in your own cloud account, behind an HTTPS endpoint with API keys. Accounts are
            managed in <TextLink href="/cloud-accounts">Cloud accounts</TextLink>.
          </>
        }
      />
      {body}
    </Page>
  );
}
