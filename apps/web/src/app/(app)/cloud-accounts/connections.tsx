"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DownloadSimpleIcon } from "@phosphor-icons/react/ssr";
import { CodeBlock } from "@/components/code-block";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { Panel, StatusTag } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { AWS_REGIONS, type Connection } from "@/lib/deploy-types";
import { connectionTemplate, createConnection, deleteConnection, updateConnection, verifyConnection } from "../deployments/actions";

type Provider = "aws" | "gcp" | "azure";

type ProviderHelp = {
  label: string;
  available: boolean;
  auth: string;
  needs: string[];
  grants: string[];
  never: string;
};

// What each connection asks of the cloud account. AWS matches the
// CloudFormation template in services/api/cfn.go; Google Cloud and Azure
// describe the planned setup.
const PROVIDERS: Record<Provider, ProviderHelp> = {
  aws: {
    label: "AWS",
    available: true,
    auth: "Keyless (OIDC federation). OpenHarness signs a 5-minute token; your account trusts it through an IAM OIDC provider, and only tokens for this connection can assume its role.",
    needs: [
      "Your 12-digit AWS account ID and a default region",
      "Permission to create a CloudFormation stack with IAM resources (CAPABILITY_NAMED_IAM)",
      "The stack creates the IAM OIDC provider (skip it if the account already has one) and the role OpenHarnessDeployer-<id>",
    ],
    grants: [
      "EC2: launch, start, stop and terminate only instances and security groups tagged with this connection; read-only Describe calls",
      "Systems Manager: read public parameters, to look up the machine image",
      "Secrets Manager: only secrets under openharness/<id>/",
      "IAM: instance roles and profiles under /openharness/<id>/, passed to EC2 only",
    ],
    never: "No access keys are created or stored, and nothing outside these resources can be touched. Delete the stack to disconnect.",
  },
  gcp: {
    label: "Google Cloud",
    available: false,
    auth: "Keyless (Workload Identity Federation). A workload identity pool trusts OpenHarness tokens for this connection and lets them act as one service account.",
    needs: [
      "A project ID and a default region",
      "Permission to create a workload identity pool, a service account and IAM bindings in that project",
    ],
    grants: [
      "Compute Engine: create and manage only instances and firewall rules labelled with this connection",
      "Secret Manager: only secrets prefixed with openharness-<id>",
      "Service Account User on the agent's own service account",
    ],
    never: "No service-account keys are created or stored. Delete the pool to disconnect.",
  },
  azure: {
    label: "Azure",
    available: false,
    auth: "Keyless (workload identity federation). A Microsoft Entra app registration trusts OpenHarness tokens for this connection through a federated credential.",
    needs: [
      "Your tenant ID, subscription ID and a default region",
      "Permission to create an app registration and role assignments on one resource group",
    ],
    grants: [
      "Virtual Machine Contributor and Network Contributor on that resource group only",
      "Key Vault Secrets Officer on the vault OpenHarness creates there",
    ],
    never: "No client secrets or certificates are created or stored. Delete the app registration to disconnect.",
  },
};

export function NewConnectionForm() {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const [provider, setProvider] = useState<Provider>("aws");
  const help = PROVIDERS[provider];

  return (
    <Panel title="Connect a cloud account">
      <RadioGroup
        name="provider"
        aria-label="Cloud provider"
        value={provider}
        onValueChange={(p) => setProvider(p as Provider)}
        className="grid gap-2 sm:grid-cols-3"
      >
        {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
          <Label
            key={p}
            htmlFor={`provider-${p}`}
            className="flex cursor-pointer items-start gap-3 border p-4 has-data-[state=checked]:border-foreground has-data-[state=checked]:bg-muted"
          >
            <RadioGroupItem id={`provider-${p}`} value={p} />
            <span className="flex flex-col gap-1">
              <span className="text-sm font-semibold">{PROVIDERS[p].label}</span>
              <span className="text-xs font-normal text-muted-foreground">{PROVIDERS[p].available ? "Available" : "Coming soon"}</span>
            </span>
          </Label>
        ))}
      </RadioGroup>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          {help.available ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const form = e.currentTarget;
                run(async () => {
                  const res = await createConnection(
                    String(f.get("name")),
                    String(f.get("accountId")).replace(/\D/g, ""),
                    String(f.get("region")),
                  );
                  if (res.error) return res.error;
                  form.reset();
                  router.refresh();
                }, "Connection added. Finish it below: download its template, create the stack, then paste the role ARN.");
              }}
            >
              <div className="flex flex-col gap-4">
                <Alert>{error}</Alert>
                <Alert kind="ok">{done}</Alert>
                <Field label="Name" name="name" required maxLength={64} placeholder="Production AWS" />
                <Field label="AWS account ID" name="accountId" required inputMode="numeric" placeholder="123456789012" />
                <div className="flex flex-col gap-2">
                  <Label htmlFor="new-connection-region">Default region</Label>
                  <NativeSelect id="new-connection-region" name="region" defaultValue="us-east-1" className="w-full">
                    {AWS_REGIONS.map((r) => (
                      <NativeSelectOption key={r} value={r}>
                        {r}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <div>
                  <Button type="submit" disabled={pending}>
                    {pending ? "Adding…" : "Add connection"}
                  </Button>
                </div>
              </div>
            </form>
          ) : (
            <p>
              <strong>{help.label} is coming soon.</strong> Deploys run on AWS today; {help.label} connections will use the keyless setup on
              the right.
            </p>
          )}
        </div>

        <aside aria-label={`What a ${help.label} connection needs`} className="flex flex-col gap-4 border bg-muted p-4">
          <p className="text-base font-semibold">
            What {help.label} needs{help.available ? "" : " (planned)"}
          </p>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Authentication</h3>
            <p>{help.auth}</p>
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">You&apos;ll need</h3>
            <ul className="list-disc space-y-1 pl-5">
              {help.needs.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">The connection can</h3>
            <ul className="list-disc space-y-1 pl-5">
              {help.grants.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-muted-foreground">{help.never}</p>
        </aside>
      </div>
    </Panel>
  );
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/x-yaml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ConnectionCard({ connection: c, canManage, issuer }: { connection: Connection; canManage: boolean; issuer: string }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const [stack, setStack] = useState<{ filename: string; stackName: string }>();
  const pill = c.status === "verified" ? "ok" : c.status === "failed" ? "bad" : "muted";
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState(false);
  // A deny from an organization policy usually means the region isn't allowed.
  const regionBlocked = c.status === "failed" && /service control policy|UnauthorizedOperation|OptInRequired/i.test(c.lastError ?? "");

  return (
    <Panel
      title={
        <>
          {c.name} <StatusTag tone={pill}>{c.status}</StatusTag>
        </>
      }
      description={
        <>
          AWS account <span className="font-mono">{c.accountId}</span> · default region {c.defaultRegion} · {c.deployments} live
          deployment
          {c.deployments === 1 ? "" : "s"}
          {c.lastCheckedAt ? (
            <>
              {" "}
              · checked <LocalTime iso={c.lastCheckedAt} />
            </>
          ) : null}
        </>
      }
    >
      {dialog}
      {c.roleArn ? (
        <CodeBlock>{c.roleArn}</CodeBlock>
      ) : null}
      {c.status === "failed" && c.lastError ? <Alert>{c.lastError}</Alert> : null}
      {regionBlocked && canManage && !editing ? (
        <p>
          AWS refused this region for the account (often an organization policy that allows only some regions).{" "}
          <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => setEditing(true)}>
            Change the default region
          </Button>{" "}
          to one it allows; the same role is checked there, no new stack needed.
        </p>
      ) : null}
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const name = String(f.get("name")).trim();
            const defaultRegion = String(f.get("region"));
            run(async () => {
              const res = await updateConnection(c.id, { name, defaultRegion });
              if (res.error) return res.error;
              setEditing(false);
              router.refresh();
            }, "Saved.");
          }}
        >
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Name" name="name" required maxLength={64} defaultValue={c.name} />
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${c.id}-region`}>Default region</Label>
                <NativeSelect id={`${c.id}-region`} name="region" defaultValue={c.defaultRegion} className="w-full">
                  {((AWS_REGIONS as readonly string[]).includes(c.defaultRegion)
                    ? [...AWS_REGIONS]
                    : [c.defaultRegion, ...AWS_REGIONS]
                  ).map((r) => (
                    <NativeSelectOption key={r} value={r}>
                      {r}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={pending}>
                {pending ? (c.roleArn ? "Saving and checking…" : "Saving…") : "Save"}
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </form>
      ) : null}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>

      {canManage && c.status !== "verified" ? (
        <ol className="list-decimal space-y-4 pl-5">
          <li>
            <div className="flex flex-col gap-2">
              <p>
                Create a stack from the CloudFormation template in account <span className="font-mono">{c.accountId}</span>:
                in the AWS console (CloudFormation → Create stack → Upload a template file), or with the AWS CLI.
              </p>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      const res = await connectionTemplate(c.id);
                      if (res.error || !res.template) return res.error ?? "No template";
                      download(res.filename!, res.template);
                      setStack({ filename: res.filename!, stackName: res.stackName! });
                    })
                  }
                >
                  <DownloadSimpleIcon data-icon="inline-start" />
                  Download the template
                </Button>
              </div>
              <CodeBlock>
                {`aws cloudformation deploy --template-file ${stack?.filename ?? "openharness-….yaml"} \\\n  --stack-name ${stack?.stackName ?? "openharness-…"} --capabilities CAPABILITY_NAMED_IAM`}
              </CodeBlock>
              <p className="text-xs text-muted-foreground">
                If the account already trusts {issuer.replace(/^https?:\/\//, "")} (another OpenHarness connection), set the parameter
                CreateOIDCProvider to false.
              </p>
            </div>
          </li>
          <li>
            <div className="flex flex-col gap-2">
              <p>
                Paste the stack&apos;s <strong>RoleArn</strong> output:
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const roleArn = String(new FormData(e.currentTarget).get("roleArn"));
                  // A failed check shows on the card itself (lastError).
                  run(async () => {
                    const res = await verifyConnection(c.id, roleArn);
                    if (res.error) return res.error;
                    router.refresh();
                  });
                }}
              >
                <div className="flex flex-col gap-2">
                  <Input
                    id={`${c.id}-role-arn`}
                    name="roleArn"
                    required
                    aria-label="Role ARN"
                    placeholder={`arn:aws:iam::${c.accountId}:role/OpenHarnessDeployer-…`}
                    defaultValue={c.roleArn ?? ""}
                  />
                  <div>
                    <Button type="submit" size="sm" disabled={pending}>
                      {pending ? "Checking…" : "Verify"}
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          </li>
        </ol>
      ) : null}

      {canManage && c.status === "verified" && stack ? (
        <div className="flex flex-col gap-2">
          <p>
            Update the existing stack with it (CloudFormation → {stack.stackName} → Update → Replace existing template), or run this in
            account <span className="font-mono">{c.accountId}</span>, then retry failed deployments:
          </p>
          <CodeBlock>
            {`aws cloudformation deploy --template-file ${stack.filename} \\\n  --stack-name ${stack.stackName} --capabilities CAPABILITY_NAMED_IAM`}
          </CodeBlock>
        </div>
      ) : null}

      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          {!editing ? (
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null}
          {c.status === "verified" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const res = await verifyConnection(c.id, c.roleArn ?? "");
                  router.refresh();
                  if (res.error) return res.error;
                }, "Checked.")
              }
            >
              {pending ? "Checking…" : "Check again"}
            </Button>
          ) : null}
          {c.status === "verified" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const res = await connectionTemplate(c.id);
                  if (res.error || !res.template) return res.error ?? "No template";
                  download(res.filename!, res.template);
                  setStack({ filename: res.filename!, stackName: res.stackName! });
                })
              }
            >
              <DownloadSimpleIcon data-icon="inline-start" />
              Download the latest template
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending || c.deployments > 0}
            onClick={async () => {
              const ok = await confirm({
                title: `Remove "${c.name}"?`,
                body: (
                  <p>
                    OpenHarness stops using this account. Delete its CloudFormation stack in AWS as well, so the role it created goes away
                    too.
                  </p>
                ),
                confirmLabel: "Remove connection",
                danger: true,
              });
              if (!ok) return;
              run(async () => {
                const res = await deleteConnection(c.id);
                if (res?.error) return res.error;
                router.refresh();
              });
            }}
          >
            Remove
          </Button>
          {c.deployments > 0 ? <span className="text-xs text-muted-foreground">Remove its deployments first.</span> : null}
        </div>
      ) : null}
    </Panel>
  );
}
