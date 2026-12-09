"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Select, SelectItem, Table, TableBody, TableCell, TableRow } from "@carbon/react";
import { Alert, useAction } from "@/components/form";
import { AWS_REGIONS, INSTANCE_TYPES, statusPill, type Connection, type Deployment } from "@/lib/deploy-types";
import { ENVIRONMENTS, type EnvName } from "@/lib/harness-types";
import { createDeployment } from "../../deployments/actions";
import { NewKey } from "../../deployments/[id]/controls";
import { StatusTag } from "@/components/carbon";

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

  return (
    <section className="card section">
      <h2>Deployments</h2>
      <p>Run an environment&apos;s version in your own AWS account, behind an HTTPS endpoint with API keys.</p>
      <Alert>{error}</Alert>
      {created ? (
        <>
          <NewKey apiKey={created.apiKey} />
          <p>
            Deployment queued. <Link href={`/deployments/${created.id}`}>Follow its progress</Link>.
          </p>
        </>
      ) : null}

      {!canDeploy ? null : verified.length === 0 ? (
        <p className="empty">
          <Link href="/cloud-accounts">Connect an AWS account</Link> to deploy.
        </p>
      ) : envs.length === 0 ? (
        <p className="empty">
          {Object.keys(environments).length === 0
            ? "Point an environment at a version first (Environments above)."
            : "Every environment you can deploy already has a deployment."}
        </p>
      ) : (
        <form
          className="inline-form build-form"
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
          <Select id={`${harnessId}-deploy-env`} name="environment" hideLabel labelText="Environment">
            {envs.map((e) => (
              <SelectItem key={e} value={e} text={`${e} (v${environments[e]})`} />
            ))}
          </Select>
          <Select
            id={`${harnessId}-deploy-connection`}
            name="connection"
            hideLabel
            labelText="AWS account"
            value={connectionId}
            onChange={(e) => setConnectionId(e.target.value)}
          >
            {verified.map((c) => (
              <SelectItem key={c.id} value={c.id} text={`${c.name} (${c.accountId})`} />
            ))}
          </Select>
          <Select
            id={`${harnessId}-deploy-region`}
            name="region"
            hideLabel
            labelText="Region"
            key={conn?.id}
            defaultValue={conn?.defaultRegion}
          >
            {Array.from(new Set([conn?.defaultRegion ?? "us-east-1", ...AWS_REGIONS])).map((r) => (
              <SelectItem key={r} value={r} text={r} />
            ))}
          </Select>
          <Select id={`${harnessId}-deploy-instance`} name="instanceType" hideLabel labelText="Instance type" defaultValue="t4g.small">
            {INSTANCE_TYPES.map((t) => (
              <SelectItem key={t.value} value={t.value} text={t.label} />
            ))}
          </Select>
          <Button type="submit" disabled={pending}>
            {pending ? "Queuing…" : "Deploy"}
          </Button>
        </form>
      )}

      {deployments.length ? (
        <div className="table-card">
          <Table>
            <TableBody>
              {deployments.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <Link href={`/deployments/${d.id}`} className="strong-link">
                      {d.environment}
                    </Link>{" "}
                    <span className="mono muted small">v{d.version}</span>
                  </TableCell>
                  <TableCell>
                    <StatusTag tone={statusPill[d.status]}>{d.status}</StatusTag>
                  </TableCell>
                  <TableCell className="mono small">{d.status === "active" ? d.endpointUrl : d.slug}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </section>
  );
}
