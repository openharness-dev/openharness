"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert, Field, copyText, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import type { EndpointKey } from "@/lib/deploy-types";
import { createEndpointKey, destroyDeployment, retryDeployment, revokeEndpointKey } from "../actions";

/**
 * Re-renders the page while the deployment is changing: every few seconds,
 * slowing down the longer it takes, and paused while the tab is hidden.
 * Says when it last checked, so a quiet page doesn't look stuck.
 */
export function AutoRefresh({ every = 5000 }: { every?: number }) {
  const router = useRouter();
  const [checkedAt, setCheckedAt] = useState<Date>();
  useEffect(() => {
    let delay = every;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (!document.hidden) {
        router.refresh();
        setCheckedAt(new Date());
      }
      delay = Math.min(delay * 1.25, 30_000);
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, delay);
    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        delay = every;
        tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router, every]);
  return (
    <p className="muted small live-note" aria-live="polite">
      <span className="live-dot" aria-hidden="true" /> Updating automatically
      {checkedAt ? ` · last checked ${checkedAt.toLocaleTimeString()}` : ""}
    </p>
  );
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

/** Shows a new key once, with a copy button. Takes focus so it's seen. */
export function NewKey({ apiKey }: { apiKey: string }) {
  const [copy, setCopy] = useState<"idle" | "ok" | "failed">("idle");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [apiKey]);
  return (
    <div className="alert ok build-ready new-key" role="status" tabIndex={-1} ref={ref}>
      <p>
        <strong>Copy this API key now.</strong> It won&apos;t be shown again; OpenHarness keeps only its hash.
      </p>
      <code className="mono key-value">{apiKey}</code>
      <div className="btn-row">
        <button
          type="button"
          className="btn secondary small"
          onClick={async () => setCopy((await copyText(apiKey)) ? "ok" : "failed")}
        >
          {copy === "ok" ? "Copied" : "Copy"}
        </button>
        {copy === "failed" ? <span className="row-status bad">Couldn&apos;t copy; select the key and copy it by hand.</span> : null}
      </div>
    </div>
  );
}

export function KeysPanel({ deploymentId, keys, canChange }: { deploymentId: string; keys: EndpointKey[]; canChange: boolean }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();
  const [fresh, setFresh] = useState<string>();
  return (
    <section className="card section">
      {dialog}
      <h2>API keys</h2>
      <p className="muted">Callers send one as a bearer token. Changes reach the running agent within about 5 minutes.</p>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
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
              {pending ? "Working…" : "Create key"}
            </button>
          </div>
        </form>
      ) : null}
      {keys.length === 0 ? (
        <p className="empty">
          No keys yet. {canChange ? "Create one above; callers need it to reach the endpoint." : "Ask an owner or admin to create one."}
        </p>
      ) : (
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
                        onClick={async () => {
                          const ok = await confirm({
                            title: `Revoke "${k.label}"?`,
                            body: <p>Callers using it get 401 within about 5 minutes. This can&apos;t be undone.</p>,
                            confirmLabel: "Revoke key",
                            danger: true,
                          });
                          if (!ok) return;
                          run(async () => {
                            const res = await revokeEndpointKey(deploymentId, k.id);
                            if (res?.error) return res.error;
                            router.refresh();
                          }, `"${k.label}" revoked.`);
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
      )}
    </section>
  );
}

export function DestroyButton({ deploymentId, name }: { deploymentId: string; name: string }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <section className="card section danger-zone">
      {dialog}
      <h2>Remove deployment</h2>
      <p>Stops the agent and deletes everything this deployment created in your cloud account.</p>
      <Alert>{error}</Alert>
      <button
        type="button"
        className="btn danger"
        disabled={pending}
        onClick={async () => {
          const ok = await confirm({
            title: `Remove ${name}?`,
            body: <p>The agent stops and everything this deployment created in your cloud account is deleted, including its secrets and DNS record.</p>,
            confirmLabel: "Remove deployment",
            danger: true,
            typeToConfirm: name,
          });
          if (!ok) return;
          run(async () => {
            const res = await destroyDeployment(deploymentId);
            if (res?.error) return res.error;
            router.refresh();
          });
        }}
      >
        {pending ? "Removing…" : `Remove ${name}`}
      </button>
    </section>
  );
}
