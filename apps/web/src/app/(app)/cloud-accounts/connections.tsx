"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Field, useAction } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { AWS_REGIONS, type Connection } from "@/lib/deploy-types";
import { connectionTemplate, createConnection, deleteConnection, verifyConnection } from "../deployments/actions";

export function NewConnectionForm() {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <section className="card section">
      <h2>Connect an AWS account</h2>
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
          });
        }}
      >
        <Alert>{error}</Alert>
        <div className="form-row">
          <Field label="Name" name="name" required maxLength={64} placeholder="Production AWS" />
          <Field label="AWS account ID" name="accountId" required inputMode="numeric" placeholder="123456789012" />
          <label className="field">
            <span>Default region</span>
            <select name="region" defaultValue="us-east-1">
              {AWS_REGIONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <button className="btn" disabled={pending}>
            {pending ? "Adding…" : "Add"}
          </button>
        </div>
      </form>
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

  return (
    <section className="card section">
      <h2>
        {c.name} <span className={`pill ${pill}`}>{c.status}</span>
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
      {c.status === "failed" && c.lastError ? <p className="alert error">{c.lastError}</p> : null}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>

      {canManage && c.status !== "verified" ? (
        <ol className="steps">
          <li>
            <button
              type="button"
              className="btn secondary small"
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
            </button>{" "}
            and create a stack from it in account <span className="mono">{c.accountId}</span>: in the AWS console (CloudFormation → Create
            stack → Upload a template file), or with the AWS CLI:
            <pre className="verify">
              {`aws cloudformation deploy --template-file ${stack?.filename ?? "openharness-….yaml"} \\\n  --stack-name ${stack?.stackName ?? "openharness-…"} --capabilities CAPABILITY_NAMED_IAM`}
            </pre>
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
              <input
                name="roleArn"
                required
                aria-label="Role ARN"
                className="mono"
                size={60}
                placeholder={`arn:aws:iam::${c.accountId}:role/OpenHarnessDeployer-…`}
                defaultValue={c.roleArn ?? ""}
              />
              <button className="btn small" disabled={pending}>
                {pending ? "Checking…" : "Verify"}
              </button>
            </form>
          </li>
        </ol>
      ) : null}

      {canManage ? (
        <div className="btn-row">
          {c.status === "verified" ? (
            <button
              type="button"
              className="btn secondary small"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const res = await verifyConnection(c.id, c.roleArn ?? "");
                  router.refresh();
                  if (res.error) return res.error;
                }, "Checked.")
              }
            >
              Check again
            </button>
          ) : null}
          <button
            type="button"
            className="btn danger small"
            disabled={pending || c.deployments > 0}
            title={c.deployments > 0 ? "Remove its deployments first" : undefined}
            onClick={() => {
              if (!confirm(`Remove the connection "${c.name}"? Delete its CloudFormation stack in AWS as well.`)) return;
              run(async () => {
                const res = await deleteConnection(c.id);
                if (res?.error) return res.error;
                router.refresh();
              });
            }}
          >
            Remove
          </button>
        </div>
      ) : null}
    </section>
  );
}
