"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  Button,
  Column,
  Grid,
  ListItem,
  Select,
  SelectItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  UnorderedList,
} from "@carbon/react";
import { Panel } from "@/components/carbon";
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
      <Stack gap={5}>
        <Alert>{error}</Alert>
        {problems?.length ? (
          <UnorderedList ref={problemsRef} tabIndex={-1}>
            {problems.slice(0, 12).map((p) => (
              <ListItem key={p}>{p}</ListItem>
            ))}
          </UnorderedList>
        ) : null}
        <Alert kind="ok">{done}</Alert>
        <Field label="Version message" name="message" maxLength={500} placeholder="What changed?" />
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save as a version"}
          </Button>
        </div>
      </Stack>
    </form>
  );
}

export function VersionActions({ id, version, previous, canWrite }: { id: string; version: number; previous?: number; canWrite: boolean }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <Stack orientation="horizontal" gap={3}>
      {dialog}
      {previous ? (
        <Button as={Link} kind="tertiary" size="sm" href={`/harnesses/${id}/compare?from=${previous}&to=${version}`}>
          Diff
        </Button>
      ) : null}
      <Button kind="tertiary" size="sm" href={`/api/app/harnesses/${id}/versions/${version}/spec`}>
        Spec
      </Button>
      {canWrite ? (
        <Button
          kind="tertiary"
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
        <span className="cds--type-helper-text-01" role="alert">
          {error}
        </span>
      ) : done ? (
        <span className="cds--type-helper-text-01" role="status">
          {done}
        </span>
      ) : null}
    </Stack>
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
      <TableContainer>
        <Table aria-label="Environments" size="md">
          <TableHead>
            <TableRow>
              <TableHeader>Environment</TableHeader>
              <TableHeader>Version</TableHeader>
              <TableHeader>Updated</TableHeader>
              <TableHeader>Point at</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {ENVIRONMENTS.map((env) => {
              const e = byName[env];
              const allowed = env === "production" ? canProd : canWrite;
              return (
                <TableRow key={env}>
                  <TableCell>
                    <strong>{env}</strong>
                  </TableCell>
                  <TableCell>
                    {e ? <span className="cds--type-code-01">v{e.version}</span> : <span className="cds--type-label-01">not set</span>}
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
                        <Stack orientation="horizontal" gap={3}>
                          <Select
                            id={`${id}-env-${env}`}
                            name="version"
                            size="sm"
                            hideLabel
                            labelText={`Version for ${env}`}
                            defaultValue={e?.version ?? versions[0]}
                          >
                            {versions.map((n) => (
                              <SelectItem key={n} value={n} text={`v${n}`} />
                            ))}
                          </Select>
                          <Button type="submit" kind="tertiary" size="sm" disabled={pending}>
                            {pending ? "Promoting…" : "Promote"}
                          </Button>
                        </Stack>
                      </form>
                    ) : env === "production" && canWrite && !canProd ? (
                      <span className="cds--type-helper-text-01">Owners and admins promote to production</span>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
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
        <Stack gap={5}>
          <Alert>{error}</Alert>
          <Alert kind="ok">{done}</Alert>
          <Grid narrow>
            <Column lg={6} md={4} sm={4}>
              <Field label="Name" name="name" defaultValue={name} required maxLength={64} />
            </Column>
            <Column lg={10} md={4} sm={4}>
              <Field label="Description" name="description" defaultValue={description} maxLength={280} />
            </Column>
          </Grid>
          <div>
            <Button type="submit" kind="tertiary" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </Stack>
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
          kind="danger--tertiary"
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
