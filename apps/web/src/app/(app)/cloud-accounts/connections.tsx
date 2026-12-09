"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Button,
  CodeSnippet,
  Column,
  Grid,
  ListItem,
  OrderedList,
  RadioTile,
  Select,
  SelectItem,
  Stack,
  TextInput,
  Tile,
  TileGroup,
  UnorderedList,
} from "@carbon/react";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { AWS_REGIONS, type Connection } from "@/lib/deploy-types";
import { Download } from "@carbon/icons-react";
import { Panel, StatusTag } from "@/components/carbon";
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
      <TileGroup<Provider> name="provider" aria-label="Cloud provider" valueSelected={provider} onChange={(p) => setProvider(p)}>
        <Grid narrow>
          {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
            <Column key={p} lg={4} md={4} sm={4}>
              <RadioTile id={`provider-${p}`} value={p}>
                <Stack gap={3}>
                  <span className="cds--type-productive-heading-02">{PROVIDERS[p].label}</span>
                  <span className="cds--type-label-01">{PROVIDERS[p].available ? "Available" : "Coming soon"}</span>
                </Stack>
              </RadioTile>
            </Column>
          ))}
        </Grid>
      </TileGroup>

      <Grid narrow>
        <Column lg={8} md={4} sm={4}>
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
              <Stack gap={5}>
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
              </Stack>
            </form>
          ) : (
            <p className="cds--type-body-long-01">
              <strong>{help.label} is coming soon.</strong> Deploys run on AWS today; {help.label} connections will use the keyless setup on
              the right.
            </p>
          )}
        </Column>

        <Column lg={8} md={4} sm={4}>
          <aside aria-label={`What a ${help.label} connection needs`}>
            <Tile>
              <Stack gap={5}>
                <p className="cds--type-productive-heading-03">
                  What {help.label} needs{help.available ? "" : " (planned)"}
                </p>
                <Stack gap={3}>
                  <h3 className="cds--type-productive-heading-01">Authentication</h3>
                  <p className="cds--type-body-long-01">{help.auth}</p>
                </Stack>
                <Stack gap={3}>
                  <h3 className="cds--type-productive-heading-01">You&apos;ll need</h3>
                  <UnorderedList>
                    {help.needs.map((n) => (
                      <ListItem key={n}>{n}</ListItem>
                    ))}
                  </UnorderedList>
                </Stack>
                <Stack gap={3}>
                  <h3 className="cds--type-productive-heading-01">The connection can</h3>
                  <UnorderedList>
                    {help.grants.map((g) => (
                      <ListItem key={g}>{g}</ListItem>
                    ))}
                  </UnorderedList>
                </Stack>
                <p className="cds--type-helper-text-01">{help.never}</p>
              </Stack>
            </Tile>
          </aside>
        </Column>
      </Grid>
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
          AWS account <span className="cds--type-code-01">{c.accountId}</span> · default region {c.defaultRegion} · {c.deployments} live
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
        <CodeSnippet type="single" feedback="Copied">
          {c.roleArn}
        </CodeSnippet>
      ) : null}
      {c.status === "failed" && c.lastError ? <Alert>{c.lastError}</Alert> : null}
      {regionBlocked && canManage && !editing ? (
        <p className="cds--type-body-long-01">
          AWS refused this region for the account (often an organization policy that allows only some regions).{" "}
          <Button kind="ghost" size="sm" onClick={() => setEditing(true)}>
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
          <Stack gap={5}>
            <Grid narrow>
              <Column lg={8} md={4} sm={4}>
                <Field label="Name" name="name" required maxLength={64} defaultValue={c.name} />
              </Column>
              <Column lg={8} md={4} sm={4}>
                <Select id={`${c.id}-region`} labelText="Default region" name="region" defaultValue={c.defaultRegion}>
                  {((AWS_REGIONS as readonly string[]).includes(c.defaultRegion)
                    ? [...AWS_REGIONS]
                    : [c.defaultRegion, ...AWS_REGIONS]
                  ).map((r) => (
                    <SelectItem key={r} value={r} text={r} />
                  ))}
                </Select>
              </Column>
            </Grid>
            <Stack orientation="horizontal" gap={3}>
              <Button type="submit" disabled={pending}>
                {pending ? (c.roleArn ? "Saving and checking…" : "Saving…") : "Save"}
              </Button>
              <Button kind="tertiary" disabled={pending} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </Stack>
          </Stack>
        </form>
      ) : null}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>

      {canManage && c.status !== "verified" ? (
        <OrderedList>
          <ListItem>
            <Stack gap={3}>
              <p className="cds--type-body-long-01">
                Create a stack from the CloudFormation template in account <span className="cds--type-code-01">{c.accountId}</span>:
                in the AWS console (CloudFormation → Create stack → Upload a template file), or with the AWS CLI.
              </p>
              <div>
                <Button
                  kind="tertiary"
                  size="sm"
                  renderIcon={Download}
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
                  Download the template
                </Button>
              </div>
              <CodeSnippet type="multi" feedback="Copied">
                {`aws cloudformation deploy --template-file ${stack?.filename ?? "openharness-….yaml"} \\\n  --stack-name ${stack?.stackName ?? "openharness-…"} --capabilities CAPABILITY_NAMED_IAM`}
              </CodeSnippet>
              <p className="cds--type-helper-text-01">
                If the account already trusts {issuer.replace(/^https?:\/\//, "")} (another OpenHarness connection), set the parameter
                CreateOIDCProvider to false.
              </p>
            </Stack>
          </ListItem>
          <ListItem>
            <Stack gap={3}>
              <p className="cds--type-body-long-01">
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
                <Stack gap={3}>
                  <TextInput
                    id={`${c.id}-role-arn`}
                    name="roleArn"
                    required
                    hideLabel
                    labelText="Role ARN"
                    placeholder={`arn:aws:iam::${c.accountId}:role/OpenHarnessDeployer-…`}
                    defaultValue={c.roleArn ?? ""}
                  />
                  <div>
                    <Button type="submit" size="sm" disabled={pending}>
                      {pending ? "Checking…" : "Verify"}
                    </Button>
                  </div>
                </Stack>
              </form>
            </Stack>
          </ListItem>
        </OrderedList>
      ) : null}

      {canManage ? (
        <Stack orientation="horizontal" gap={3}>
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
          {c.deployments > 0 ? <span className="cds--type-helper-text-01">Remove its deployments first.</span> : null}
        </Stack>
      ) : null}
    </Panel>
  );
}
