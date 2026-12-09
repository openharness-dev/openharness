"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  CodeSnippet,
  InlineLoading,
  Layer,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
  Tag,
  Tile,
} from "@carbon/react";
import { Panel } from "@/components/carbon";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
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
    <div aria-live="polite">
      <InlineLoading
        status="active"
        description={`Updating automatically${checkedAt ? ` · last checked ${checkedAt.toLocaleTimeString()}` : ""}`}
      />
    </div>
  );
}

export function RetryButton({ deploymentId }: { deploymentId: string }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <>
      <Alert>{error}</Alert>
      <div>
        <Button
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
        </Button>
      </div>
    </>
  );
}

/** Shows a new key once, with a copy button. Takes focus so it's seen. */
export function NewKey({ apiKey }: { apiKey: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [apiKey]);
  return (
    <Layer>
      <Tile role="status" tabIndex={-1} ref={ref}>
        <Stack gap={3}>
          <p className="cds--type-body-long-01">
            <strong>Copy this API key now.</strong> It won&apos;t be shown again; OpenHarness keeps only its hash.
          </p>
          <CodeSnippet type="single" feedback="Copied">
            {apiKey}
          </CodeSnippet>
        </Stack>
      </Tile>
    </Layer>
  );
}

export function KeysPanel({ deploymentId, keys, canChange }: { deploymentId: string; keys: EndpointKey[]; canChange: boolean }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();
  const [fresh, setFresh] = useState<string>();
  return (
    <Panel title="API keys" description="Callers send one as a bearer token. Changes reach the running agent within about 5 minutes.">
      {dialog}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      {fresh ? <NewKey apiKey={fresh} /> : null}
      {canChange ? (
        <form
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
          <Stack gap={5}>
            <Field label="Label" name="label" required maxLength={64} placeholder="Website chat" />
            <div>
              <Button type="submit" kind="tertiary" disabled={pending}>
                {pending ? "Working…" : "Create key"}
              </Button>
            </div>
          </Stack>
        </form>
      ) : null}
      {keys.length === 0 ? (
        <p className="cds--type-body-long-01">
          No keys yet. {canChange ? "Create one above; callers need it to reach the endpoint." : "Ask an owner or admin to create one."}
        </p>
      ) : (
        <TableContainer>
          <Table aria-label="API keys">
            <TableBody>
              {keys.map((k) => (
                <TableRow key={k.id}>
                  <TableCell>
                    {k.label} <span className="cds--type-code-01">{k.prefix}…</span>
                  </TableCell>
                  <TableCell>
                    <LocalTime iso={k.createdAt} />
                    {k.createdBy ? ` · ${k.createdBy}` : ""}
                  </TableCell>
                  <TableCell>
                    {k.revokedAt ? (
                      <Tag as="span" type="gray" size="sm">
                        revoked
                      </Tag>
                    ) : canChange ? (
                      <Button
                        kind="tertiary"
                        size="sm"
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
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Panel>
  );
}

export function DestroyButton({ deploymentId, name }: { deploymentId: string; name: string }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <Panel title="Remove deployment" description="Stops the agent and deletes everything this deployment created in your cloud account.">
      {dialog}
      <Alert>{error}</Alert>
      <div>
        <Button
          kind="danger--tertiary"
          disabled={pending}
          onClick={async () => {
            const ok = await confirm({
              title: `Remove ${name}?`,
              body: (
                <p>
                  The agent stops and everything this deployment created in your cloud account is deleted, including its secrets and DNS
                  record.
                </p>
              ),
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
        </Button>
      </div>
    </Panel>
  );
}
