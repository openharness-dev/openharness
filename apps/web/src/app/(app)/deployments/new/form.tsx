"use client";
// The one place deployments are created: pick a harness, an environment, the
// version it should run, the cloud account, region and server size. If the
// environment doesn't point at that version yet, deploying points it there
// first (the same as Promote on the harness page).
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldGroup, Field as UiField, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Alert, useAction } from "@/components/form";
import { LinkButton, Panel, TextLink } from "@/components/page";
import { AWS_REGIONS, INSTANCE_TYPES, type Connection, type Deployment } from "@/lib/deploy-types";
import { ENVIRONMENTS, type EnvName, type HarnessSummary } from "@/lib/harness-types";
import { promote } from "../../harnesses/actions";
import { createDeployment } from "../actions";
import { NewKey } from "../[id]/controls";

export function NewDeploymentForm({
  harnesses,
  connections,
  deployments,
  initialHarness,
  canProd,
  canPromote,
}: {
  harnesses: HarnessSummary[];
  connections: Connection[];
  deployments: Deployment[];
  initialHarness?: string;
  canProd: boolean;
  /** May point dev and staging at another version (production needs canProd). */
  canPromote: boolean;
}) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const [created, setCreated] = useState<{ id: string; apiKey: string; name: string }>();

  const deployable = harnesses.filter((h) => h.latestVersion);
  const [harnessId, setHarnessId] = useState(
    deployable.find((h) => h.id === initialHarness)?.id ?? deployable[0]?.id ?? "",
  );
  const harness = deployable.find((h) => h.id === harnessId);
  const notDeployable = initialHarness && !deployable.some((h) => h.id === initialHarness) ? harnesses.find((h) => h.id === initialHarness) : undefined;

  // An environment holds one deployment at a time (until it's removed).
  const existing = deployments.filter((d) => d.harnessId === harnessId && d.status !== "destroyed");
  const taken = new Map(existing.map((d) => [d.environment, d]));
  const allowed = (e: EnvName) => e !== "production" || canProd;
  const firstFree = ENVIRONMENTS.find((e) => !taken.has(e) && allowed(e));
  const [env, setEnv] = useState<EnvName | undefined>(firstFree);
  const environment = env && !taken.has(env) && allowed(env) ? env : firstFree;

  const current = environment ? harness?.environments[environment] : undefined;
  const versions = harness?.latestVersion ? Array.from({ length: harness.latestVersion }, (_, i) => harness.latestVersion! - i) : [];
  const mayPromote = environment === "production" ? canProd : canPromote;
  const [picked, setPicked] = useState<number>();
  const version = mayPromote ? (picked && versions.includes(picked) ? picked : (current ?? versions[0])) : current;

  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? "");
  const conn = connections.find((c) => c.id === connectionId);

  if (created) {
    return (
      <Panel title="Deployment queued" description={`${created.name} is being set up in your account. This usually takes a few minutes.`}>
        <NewKey apiKey={created.apiKey} />
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/deployments/${created.id}`}>Follow its progress</LinkButton>
          <LinkButton variant="outline" href="/deployments">
            All deployments
          </LinkButton>
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      {notDeployable ? (
        <Alert kind="info">
          {notDeployable.name} has no saved version yet. Save one on its <TextLink href={`/harnesses/${notDeployable.id}`}>harness page</TextLink>, then
          deploy it.
        </Alert>
      ) : null}
      <Alert>{error}</Alert>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!harness || !environment || !version) return;
          const f = new FormData(e.currentTarget);
          const region = String(f.get("region"));
          const instanceType = String(f.get("instanceType"));
          run(async () => {
            if (current !== version) {
              const p = await promote(harness.id, environment, version);
              if (p?.error) return `Couldn't point ${environment} at v${version}: ${p.error}`;
            }
            const res = await createDeployment(harness.id, { environment, connectionId, region, instanceType });
            if (res.error || !res.deployment || !res.apiKey) return res.error ?? "Deploy failed";
            setCreated({ id: res.deployment.id, apiKey: res.apiKey, name: `${harness.name} (${environment}, v${version})` });
            router.refresh();
          });
        }}
      >
        <FieldGroup>
          <UiField>
            <FieldLabel htmlFor="deploy-harness">Harness</FieldLabel>
            <NativeSelect
              id="deploy-harness"
              className="w-full"
              value={harnessId}
              onChange={(e) => {
                setHarnessId(e.target.value);
                setEnv(undefined);
                setPicked(undefined);
              }}
            >
              {deployable.map((h) => (
                <NativeSelectOption key={h.id} value={h.id}>
                  {h.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </UiField>

          <div className="grid gap-4 sm:grid-cols-2">
            <UiField>
              <FieldLabel htmlFor="deploy-env">Environment</FieldLabel>
              <NativeSelect
                id="deploy-env"
                className="w-full"
                value={environment ?? ""}
                disabled={!firstFree}
                onChange={(e) => {
                  setEnv(e.target.value as EnvName);
                  setPicked(undefined);
                }}
              >
                {ENVIRONMENTS.map((e) => (
                  <NativeSelectOption key={e} value={e} disabled={taken.has(e) || !allowed(e)}>
                    {`${e} · ${taken.has(e) ? "already deployed" : !allowed(e) ? "needs a production role" : harness?.environments[e] ? `v${harness.environments[e]}` : "not set"}`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </UiField>
            <UiField>
              <FieldLabel htmlFor="deploy-version">Version</FieldLabel>
              <NativeSelect
                id="deploy-version"
                className="w-full"
                value={version ?? ""}
                disabled={!environment || !mayPromote}
                onChange={(e) => setPicked(Number(e.target.value))}
              >
                {!version ? <NativeSelectOption value="">No version</NativeSelectOption> : null}
                {versions.map((v) => (
                  <NativeSelectOption key={v} value={v}>
                    {`v${v}${v === harness?.latestVersion ? " (latest)" : ""}${v === current ? ` (${environment} now)` : ""}`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </UiField>
          </div>
          {environment && version && current !== version ? (
            <FieldDescription>
              {current ? `${environment} runs v${current} now; deploying points it at v${version}.` : `Deploying points ${environment} at v${version}.`}
            </FieldDescription>
          ) : null}
          {environment && !version ? (
            <FieldDescription>
              {environment} doesn&apos;t point at a version, and your role can&apos;t set it. Ask someone who can edit this harness.
            </FieldDescription>
          ) : null}
          {existing.length ? (
            <FieldDescription>
              Already deployed:{" "}
              {existing.map((d, i) => (
                <span key={d.id}>
                  {i ? ", " : ""}
                  <TextLink href={`/deployments/${d.id}`}>{d.environment}</TextLink> ({d.status})
                </span>
              ))}
              . Remove a deployment to deploy that environment again.
            </FieldDescription>
          ) : null}

          <UiField>
            <FieldLabel htmlFor="deploy-connection">Cloud account</FieldLabel>
            <NativeSelect id="deploy-connection" className="w-full" value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>
              {connections.map((c) => (
                <NativeSelectOption key={c.id} value={c.id}>
                  {`${c.name} · AWS ${c.accountId}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </UiField>

          <div className="grid gap-4 sm:grid-cols-2">
            <UiField>
              <FieldLabel htmlFor="deploy-region">Region</FieldLabel>
              <NativeSelect id="deploy-region" name="region" className="w-full" key={conn?.id} defaultValue={conn?.defaultRegion}>
                {Array.from(new Set([conn?.defaultRegion ?? "us-east-1", ...AWS_REGIONS])).map((r) => (
                  <NativeSelectOption key={r} value={r}>
                    {r}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </UiField>
            <UiField>
              <FieldLabel htmlFor="deploy-instance">Server size</FieldLabel>
              <NativeSelect id="deploy-instance" name="instanceType" className="w-full" defaultValue="t4g.small">
                {INSTANCE_TYPES.map((t) => (
                  <NativeSelectOption key={t.value} value={t.value}>
                    {t.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </UiField>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={pending || !harness || !environment || !version || !connectionId}>
              {pending ? "Queuing…" : "Deploy"}
            </Button>
            {harness && environment && version ? (
              <span className="text-xs text-muted-foreground">
                Deploys {harness.name} v{version} to {environment}.
              </span>
            ) : null}
          </div>
        </FieldGroup>
      </form>
    </Panel>
  );
}
