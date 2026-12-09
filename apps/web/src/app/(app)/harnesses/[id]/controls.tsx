"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkButton, Panel, TableFrame } from "@/components/page";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { ENVIRONMENTS, type EnvName } from "@/lib/harness-types";
import { deleteHarness, promote, renameHarness, restoreVersion, saveVersion } from "../actions";

export function SaveVersionForm({ id }: { id: string }) {
  const router = useRouter();
  const [problems, setProblems] = useState<string[]>();
  const { pending, error, done, run } = useAction();
  const problemsRef = useRef<HTMLUListElement>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const message = String(new FormData(form).get("message") ?? "");
        setProblems(undefined);
        run(async () => {
          const res = await saveVersion(id, message);
          if (res?.error) {
            setProblems(res.problems);
            requestAnimationFrame(() => problemsRef.current?.focus());
            return res.error;
          }
          form.reset();
          router.refresh();
        }, "Version saved.");
      }}
    >
      <div className="flex flex-col gap-4">
        <Alert>{error}</Alert>
        {problems?.length ? (
          <ul ref={problemsRef} tabIndex={-1} className="list-disc space-y-1 pl-5">
            {problems.slice(0, 12).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
        <Alert kind="ok">{done}</Alert>
        <Field label="Version message" name="message" maxLength={500} placeholder="What changed?" />
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save as a version"}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function VersionActions({ id, version, previous, canWrite }: { id: string; version: number; previous?: number; canWrite: boolean }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {dialog}
      {previous ? (
        <LinkButton variant="outline" size="sm" href={`/harnesses/${id}/compare?from=${previous}&to=${version}`}>
          Diff
        </LinkButton>
      ) : null}
      <Button asChild variant="outline" size="sm">
        <a href={`/api/app/harnesses/${id}/versions/${version}/spec`}>Spec</a>
      </Button>
      {canWrite ? (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={async () => {
            const ok = await confirm({
              title: `Restore v${version} as the draft?`,
              body: <p>The current draft is replaced. It&apos;s kept only if you saved it as a version.</p>,
              confirmLabel: `Restore v${version}`,
            });
            if (!ok) return;
            run(async () => {
              const res = await restoreVersion(id, version);
              if (res?.error) return res.error;
              router.refresh();
            }, `Draft restored from v${version}.`);
          }}
        >
          {pending ? "Restoring…" : "Restore"}
        </Button>
      ) : null}
      {error ? (
        <span className="text-xs font-medium text-foreground" role="alert">
          {error}
        </span>
      ) : done ? (
        <span className="text-xs text-muted-foreground" role="status">
          {done}
        </span>
      ) : null}
    </div>
  );
}

type Env = { name: EnvName; version: number; updatedBy: string | null; updatedAt: string };

export function EnvironmentsPanel({
  id,
  versions,
  current,
  canWrite,
  canProd,
}: {
  id: string;
  versions: number[];
  current: Env[];
  canWrite: boolean;
  canProd: boolean;
}) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const byName = Object.fromEntries(current.map((e) => [e.name, e]));
  return (
    <Panel title="Environments" description="Each environment points at one version; deploying an environment runs its version.">
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <TableFrame>
        <Table aria-label="Environments">
          <TableHeader>
            <TableRow>
              <TableHead>Environment</TableHead>
              <TableHead>Version</TableHead>
              <TableHead>Updated</TableHead>
              <TableHead>Point at</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ENVIRONMENTS.map((env) => {
              const e = byName[env];
              const allowed = env === "production" ? canProd : canWrite;
              return (
                <TableRow key={env}>
                  <TableCell>
                    <strong className="font-semibold">{env}</strong>
                  </TableCell>
                  <TableCell>
                    {e ? <span className="font-mono text-xs">v{e.version}</span> : <span className="text-xs text-muted-foreground">not set</span>}
                  </TableCell>
                  <TableCell>
                    {e ? (
                      <>
                        <LocalTime iso={e.updatedAt} />
                        {e.updatedBy ? ` · ${e.updatedBy}` : ""}
                      </>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {allowed && versions.length ? (
                      <form
                        onSubmit={(ev) => {
                          ev.preventDefault();
                          const version = Number(new FormData(ev.currentTarget).get("version"));
                          run(async () => {
                            const res = await promote(id, env, version);
                            if (res?.error) return res.error;
                            router.refresh();
                          }, `${env} now points at v${version}.`);
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <NativeSelect
                            id={`${id}-env-${env}`}
                            name="version"
                            size="sm"
                            aria-label={`Version for ${env}`}
                            defaultValue={e?.version ?? versions[0]}
                          >
                            {versions.map((n) => (
                              <NativeSelectOption key={n} value={n}>
                                {`v${n}`}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                          <Button type="submit" variant="outline" size="sm" disabled={pending}>
                            {pending ? "Promoting…" : "Promote"}
                          </Button>
                        </div>
                      </form>
                    ) : env === "production" && canWrite && !canProd ? (
                      <span className="text-xs text-muted-foreground">Owners and admins promote to production</span>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableFrame>
    </Panel>
  );
}

export function DetailsForm({ id, name, description }: { id: string; name: string; description: string }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  return (
    <Panel title="Details">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(async () => {
            const res = await renameHarness(id, String(f.get("name")), String(f.get("description")));
            if (res?.error) return res.error;
            router.refresh();
          }, "Saved.");
        }}
      >
        <div className="flex flex-col gap-4">
          <Alert>{error}</Alert>
          <Alert kind="ok">{done}</Alert>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-[3fr_5fr]">
            <Field label="Name" name="name" defaultValue={name} required maxLength={64} />
            <Field label="Description" name="description" defaultValue={description} maxLength={280} />
          </div>
          <div>
            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </form>
    </Panel>
  );
}

export function DangerZone({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <Panel
      title="Delete harness"
      description="It disappears from the list and the name becomes free. Versions are kept for 30 days, then removed."
    >
      {dialog}
      <Alert>{error}</Alert>
      <div>
        <Button
          variant="outline"
          disabled={pending}
          onClick={async () => {
            const ok = await confirm({
              title: `Delete ${name}?`,
              body: <p>It leaves the list and its name becomes free. Versions are kept for 30 days, then removed.</p>,
              confirmLabel: "Delete harness",
              danger: true,
              typeToConfirm: name,
            });
            if (!ok) return;
            run(async () => {
              const res = await deleteHarness(id);
              if (res?.error) return res.error;
              router.push("/harnesses");
            });
          }}
        >
          {pending ? "Deleting…" : `Delete ${name}`}
        </Button>
      </div>
    </Panel>
  );
}
