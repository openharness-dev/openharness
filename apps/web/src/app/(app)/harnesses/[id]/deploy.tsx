"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { Alert, useAction } from "@/components/form";
import { AWS_REGIONS, INSTANCE_TYPES, statusPill, type Connection, type Deployment } from "@/lib/deploy-types";
import { ENVIRONMENTS, type EnvName } from "@/lib/harness-types";
import { createDeployment } from "../../deployments/actions";
import { NewKey } from "../../deployments/[id]/controls";
import { Panel, StatusTag, TableFrame, TextLink } from "@/components/page";

/**
 * Deploy an environment's current version into a connected AWS account, and
 * list this harness's deployments.
 */
export function DeployPanel({
  harnessId,
  environments,
  deployments,
  connections,
  canDeploy,
  canProd,
}: {
  harnessId: string;
  environments: Partial<Record<EnvName, number>>;
  deployments: Deployment[];
  connections: Connection[];
  canDeploy: boolean;
  canProd: boolean;
}) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const [created, setCreated] = useState<{ id: string; apiKey: string }>();
  const verified = connections.filter((c) => c.status === "verified");
  const live = new Set(deployments.filter((d) => d.status !== "destroyed").map((d) => d.environment));
  const envs = ENVIRONMENTS.filter((e) => environments[e] && !live.has(e) && (e !== "production" || canProd));
  const [connectionId, setConnectionId] = useState(verified[0]?.id ?? "");
  const conn = verified.find((c) => c.id === connectionId);
  // Arriving from the editor's "Deploy to your cloud" (#deployments): the
  // page streams in after the browser looked for the anchor, so scroll here.
  useEffect(() => {
    if (window.location.hash === "#deployments") {
      document.getElementById("deployments")?.scrollIntoView({ block: "start" });
    }
  }, []);

  return (
    <Panel id="deployments" title="Deployments" description="Run an environment's version in your own AWS account, behind an HTTPS endpoint with API keys.">
      <Alert>{error}</Alert>
      {created ? (
        <>
          <NewKey apiKey={created.apiKey} />
          <p>
            Deployment queued.{" "}
            <TextLink href={`/deployments/${created.id}`}>Follow its progress</TextLink>
            .
          </p>
        </>
      ) : null}

      {!canDeploy ? null : verified.length === 0 ? (
        <p>
          <TextLink href="/cloud-accounts">Connect an AWS account</TextLink>{" "}
          to deploy.
        </p>
      ) : envs.length === 0 ? (
        <p>
          {Object.keys(environments).length === 0
            ? "Point an environment at a version first (Environments above)."
            : "Every environment you can deploy already has a deployment."}
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const input = {
              environment: String(f.get("environment")),
              connectionId,
              region: String(f.get("region")),
              instanceType: String(f.get("instanceType")),
            };
            run(async () => {
              const res = await createDeployment(harnessId, input);
              if (res.error || !res.deployment || !res.apiKey) return res.error ?? "Deploy failed";
              setCreated({ id: res.deployment.id, apiKey: res.apiKey });
              router.refresh();
            });
          }}
        >
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <NativeSelect id={`${harnessId}-deploy-env`} name="environment" className="w-full" aria-label="Environment">
                {envs.map((e) => (
                  <NativeSelectOption key={e} value={e}>
                    {`${e} (v${environments[e]})`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                id={`${harnessId}-deploy-connection`}
                name="connection"
                className="w-full"
                aria-label="AWS account"
                value={connectionId}
                onChange={(e) => setConnectionId(e.target.value)}
              >
                {verified.map((c) => (
                  <NativeSelectOption key={c.id} value={c.id}>
                    {`${c.name} (${c.accountId})`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                id={`${harnessId}-deploy-region`}
                name="region"
                className="w-full"
                aria-label="Region"
                key={conn?.id}
                defaultValue={conn?.defaultRegion}
              >
                {Array.from(new Set([conn?.defaultRegion ?? "us-east-1", ...AWS_REGIONS])).map((r) => (
                  <NativeSelectOption key={r} value={r}>
                    {r}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                id={`${harnessId}-deploy-instance`}
                name="instanceType"
                className="w-full"
                aria-label="Instance type"
                defaultValue="t4g.small"
              >
                {INSTANCE_TYPES.map((t) => (
                  <NativeSelectOption key={t.value} value={t.value}>
                    {t.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? "Queuing…" : "Deploy"}
              </Button>
            </div>
          </div>
        </form>
      )}

      {deployments.length ? (
        <TableFrame>
          <Table aria-label="Deployments of this harness">
            <TableBody>
              {deployments.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <TextLink href={`/deployments/${d.id}`}>{d.environment}</TextLink>{" "}
                    <span className="font-mono text-xs">v{d.version}</span>
                  </TableCell>
                  <TableCell>
                    <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-xs">{d.status === "active" ? d.endpointUrl : d.slug}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
      ) : null}
    </Panel>
  );
}
