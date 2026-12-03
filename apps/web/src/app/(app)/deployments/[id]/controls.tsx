"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Field, useAction } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import type { EndpointKey } from "@/lib/deploy-types";
import { createEndpointKey, destroyDeployment, retryDeployment, revokeEndpointKey } from "../actions";

/** Re-renders the page every few seconds while the deployment is changing. */
export function AutoRefresh({ every = 5000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), every);
    return () => clearInterval(t);
  }, [router, every]);
  return null;
}

export function RetryButton({ deploymentId }: { deploymentId: string }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <>
      <Alert>{error}</Alert>
      <button
        type="button"
        className="btn"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const res = await retryDeployment(deploymentId);
            if (res?.error) return res.error;
            router.refresh();
          })
        }
      >
        {pending ? "Queuing…" : "Retry"}
      </button>
    </>
  );
}

/** Shows a new key once, with a copy button. */
export function NewKey({ apiKey }: { apiKey: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="alert ok build-ready" role="status">
      <p>
        <strong>Copy this API key now.</strong> It won&apos;t be shown again; OpenHarness keeps only its hash.
      </p>
      <p className="inline-form">
        <code className="mono">{apiKey}</code>{" "}
        <button
          type="button"
          className="btn secondary small"
          onClick={() => navigator.clipboard.writeText(apiKey).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </p>
    </div>
  );
}

export function KeysPanel({ deploymentId, keys, canChange }: { deploymentId: string; keys: EndpointKey[]; canChange: boolean }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const [fresh, setFresh] = useState<string>();
  return (
    <section className="card section">
      <h2>API keys</h2>
      <p className="muted">Callers send one as a bearer token. Changes reach the running agent within about 5 minutes.</p>
      <Alert>{error}</Alert>
      {fresh ? <NewKey apiKey={fresh} /> : null}
      {canChange ? (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const label = String(new FormData(form).get("label"));
            run(async () => {
              const res = await createEndpointKey(deploymentId, label);
              if (res.error) return res.error;
              setFresh(res.apiKey);
              form.reset();
              router.refresh();
            });
          }}
        >
          <div className="form-row">
            <Field label="Label" name="label" required maxLength={64} placeholder="Website chat" />
            <button className="btn secondary" disabled={pending}>
              Create key
            </button>
          </div>
        </form>
      ) : null}
      <div className="table-card">
        <table className="table">
          <tbody>
            {keys.map((k) => (
              <tr key={k.id}>
                <td>
                  {k.label} <span className="mono muted small">{k.prefix}…</span>
                </td>
                <td className="muted small">
                  <LocalTime iso={k.createdAt} />
                  {k.createdBy ? ` · ${k.createdBy}` : ""}
                </td>
                <td className="actions">
                  {k.revokedAt ? (
                    <span className="pill muted">revoked</span>
                  ) : canChange ? (
                    <button
                      type="button"
                      className="btn secondary small"
                      disabled={pending}
                      onClick={() => {
                        if (!confirm(`Revoke "${k.label}"? Callers using it will get 401 within about 5 minutes.`)) return;
                        run(async () => {
                          const res = await revokeEndpointKey(deploymentId, k.id);
                          if (res?.error) return res.error;
                          router.refresh();
                        });
                      }}
                    >
                      Revoke
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function DestroyButton({ deploymentId, name }: { deploymentId: string; name: string }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <section className="card section danger-zone">
      <h2>Remove deployment</h2>
      <p>Stops the agent and deletes everything this deployment created in your AWS account.</p>
      <Alert>{error}</Alert>
      <button
        type="button"
        className="btn danger"
        disabled={pending}
        onClick={() => {
          if (prompt(`Type the deployment name to remove it: ${name}`) !== name) return;
          run(async () => {
            const res = await destroyDeployment(deploymentId);
            if (res?.error) return res.error;
            router.refresh();
          });
        }}
      >
        Remove {name}
      </button>
    </section>
  );
}
