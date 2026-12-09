"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, CodeSnippet, RadioTile, Select, SelectItem, TextInput, TileGroup } from "@carbon/react";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { AWS_REGIONS, type Connection } from "@/lib/deploy-types";
import { StatusTag } from "@/components/carbon";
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
    <section className="card section">
      <h2>Connect a cloud account</h2>
      <TileGroup<Provider>
        name="provider"
        className="provider-tiles"
        aria-label="Cloud provider"
        valueSelected={provider}
        onChange={(p) => setProvider(p)}
      >
        {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
          <RadioTile key={p} id={`provider-${p}`} value={p} className="provider-option" data-checked={p === provider || undefined}>
            <span className="provider-name">{PROVIDERS[p].label}</span>
            <span className="provider-tag">{PROVIDERS[p].available ? "Available" : "Coming soon"}</span>
          </RadioTile>
        ))}
      </TileGroup>

      <div className="connect-grid">
        {help.available ? (
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const form = e.currentTarget;
              run(async () => {
                const res = await createConnection(String(f.get("name")), String(f.get("accountId")).replace(/\D/g, ""), String(f.get("region")));
                if (res.error) return res.error;
                form.reset();
                router.refresh();
              }, "Connection added. Finish it below: download its template, create the stack, then paste the role ARN.");
            }}
          >
            <Alert>{error}</Alert>
            <Alert kind="ok">{done}</Alert>
            <Field label="Name" name="name" required maxLength={64} placeholder="Production AWS" />
            <Field label="AWS account ID" name="accountId" required inputMode="numeric" placeholder="123456789012" />
            <Select id="new-connection-region" labelText="Default region" name="region" defaultValue="us-east-1">
              {AWS_REGIONS.map((r) => (
                <SelectItem key={r} value={r} text={r} />
              ))}
            </Select>
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? "Adding…" : "Add connection"}
              </Button>
            </div>
          </form>
        ) : (
          <div className="connect-soon">
            <p>
              <strong>{help.label} is coming soon.</strong> Deploys run on AWS today; {help.label} connections will use the
              keyless setup on the right.
            </p>
          </div>
        )}

        <aside className="connect-help" aria-label={`What a ${help.label} connection needs`}>
          <p className="connect-help-title">
            What {help.label} needs{help.available ? "" : " (planned)"}
          </p>
          <h3>Authentication</h3>
          <p>{help.auth}</p>
          <h3>You&apos;ll need</h3>
          <ul>
            {help.needs.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <h3>The connection can</h3>
          <ul>
            {help.grants.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
          <p className="connect-help-never">{help.never}</p>
        </aside>
      </div>
    </section>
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
    <section className="card section">
      {dialog}
      <h2>
        {c.name} <StatusTag tone={pill}>{c.status}</StatusTag>
      </h2>
      <p className="muted small">
        AWS account <span className="mono">{c.accountId}</span> · default region {c.defaultRegion} · {c.deployments} live deployment
        {c.deployments === 1 ? "" : "s"}
        {c.lastCheckedAt ? (
          <>
            {" "}
            · checked <LocalTime iso={c.lastCheckedAt} />
          </>
        ) : null}
      </p>
      {c.roleArn ? <p className="mono small">{c.roleArn}</p> : null}
      {c.status === "failed" && c.lastError ? <Alert>{c.lastError}</Alert> : null}
      {regionBlocked && canManage && !editing ? (
        <p className="small">
          AWS refused this region for the account (often an organization policy that allows only some regions).{" "}
          <button type="button" className="linklike" onClick={() => setEditing(true)}>
            Change the default region
          </button>{" "}
          to one it allows; the same role is checked there, no new stack needed.
        </p>
      ) : null}
      {editing ? (
        <form
          className="form-row connection-edit"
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
          <Field label="Name" name="name" required maxLength={64} defaultValue={c.name} />
          <Select id={`${c.id}-region`} labelText="Default region" name="region" defaultValue={c.defaultRegion}>
            {((AWS_REGIONS as readonly string[]).includes(c.defaultRegion) ? [...AWS_REGIONS] : [c.defaultRegion, ...AWS_REGIONS]).map((r) => (
              <SelectItem key={r} value={r} text={r} />
            ))}
          </Select>
          <Button type="submit" disabled={pending}>
            {pending ? (c.roleArn ? "Saving and checking…" : "Saving…") : "Save"}
          </Button>
          <Button kind="tertiary" disabled={pending} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : null}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>

      {canManage && c.status !== "verified" ? (
        <ol className="steps">
          <li>
            <Button
              kind="tertiary"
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
              Download the CloudFormation template
            </Button>{" "}
            and create a stack from it in account <span className="mono">{c.accountId}</span>: in the AWS console (CloudFormation → Create
            stack → Upload a template file), or with the AWS CLI:
            <CodeSnippet type="multi" feedback="Copied" className="verify-snippet">
              {`aws cloudformation deploy --template-file ${stack?.filename ?? "openharness-….yaml"} \\\n  --stack-name ${stack?.stackName ?? "openharness-…"} --capabilities CAPABILITY_NAMED_IAM`}
            </CodeSnippet>
            <span className="muted small">
              If the account already trusts {issuer.replace(/^https?:\/\//, "")} (another OpenHarness connection), set the parameter
              CreateOIDCProvider to false.
            </span>
          </li>
          <li>
            Paste the stack&apos;s <strong>RoleArn</strong> output:
            <form
              className="inline-form build-form"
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
              <TextInput
                id={`${c.id}-role-arn`}
                name="roleArn"
                required
                hideLabel
                labelText="Role ARN"
                className="mono"
                placeholder={`arn:aws:iam::${c.accountId}:role/OpenHarnessDeployer-…`}
                defaultValue={c.roleArn ?? ""}
              />
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? "Checking…" : "Verify"}
              </Button>
            </form>
          </li>
        </ol>
      ) : null}

      {canManage ? (
        <div className="btn-row">
          {!editing ? (
            <Button kind="tertiary" size="sm" disabled={pending} onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null}
          {c.status === "verified" ? (
            <Button
              kind="tertiary"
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
          <Button
            kind="danger--tertiary"
            size="sm"
            disabled={pending || c.deployments > 0}
            onClick={async () => {
              const ok = await confirm({
                title: `Remove "${c.name}"?`,
                body: (
                  <p>
                    OpenHarness stops using this account. Delete its CloudFormation stack in AWS as well, so the role it created
                    goes away too.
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
          {c.deployments > 0 ? <span className="row-status">Remove its deployments first.</span> : null}
        </div>
      ) : null}
    </section>
  );
}
