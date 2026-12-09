"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CodeBlock } from "@/components/code-block";
import { Panel, TableFrame, TextLink } from "@/components/page";
import { Alert, useAction } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { BUILD_TARGETS, type BuildLink, type BuildRecord } from "@/lib/harness-types";
import { untilBuilt } from "@/lib/until-built";
import { buildLink, buildVersion } from "../actions";

const targetLabel = (b: BuildRecord) =>
  (BUILD_TARGETS.find((t) => t.value === `${b.os}/${b.arch}`)?.label ?? `${b.os}/${b.arch}`) + (b.docker ? " + Docker" : "");

const size = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function guessTarget(): string {
  const ua = navigator.userAgent;
  if (/Mac/.test(ua)) return "darwin/arm64";
  if (/Win/.test(ua)) return "windows/amd64";
  return "linux/amd64";
}

const noSubscribe = () => () => {};

/** Start the browser download without leaving the page. */
function startDownload(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Signed builds of saved versions. The builder caches each (spec, target)
 * build, signs it with the instance's minisign key and hands out download
 * links that work for 10 minutes; "Download again" mints a new one.
 */
export function BuildsPanel({
  id,
  versions,
  builds,
  canBuild,
}: {
  id: string;
  versions: number[];
  builds: BuildRecord[];
  canBuild: boolean;
}) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const [problems, setProblems] = useState<string[]>();
  const [last, setLast] = useState<BuildLink>();
  // The visitor's platform, after hydration (the server can't know it).
  const guessed = useSyncExternalStore(noSubscribe, guessTarget, () => "linux/amd64");
  const [picked, setTarget] = useState<string>();
  const target = picked ?? guessed;

  // Stop asking about a build once this page is left; it finishes anyway
  // and shows up in the list next time.
  const [lifetime] = useState(() => new AbortController());
  useEffect(() => () => lifetime.abort(), [lifetime]);

  const onLink = (res: Awaited<ReturnType<typeof buildVersion>>) => {
    if (lifetime.signal.aborted) return;
    if (!res.ok) {
      setProblems(res.problems);
      return res.error;
    }
    setProblems(undefined);
    setLast(res.link);
    startDownload(res.link.downloadUrl);
    router.refresh();
  };

  return (
    <Panel
      title="Builds"
      description={
        <>
          Build a saved version into a signed binary. Each download comes with a{" "}
          <TextLink external href="https://jedisct1.github.io/minisign/" target="_blank" rel="noreferrer">
            minisign
          </TextLink>{" "}
          signature from this instance&apos;s{" "}
          <TextLink external href="/signing-key.pub" download>
            signing key
          </TextLink>
          .
        </>
      }
    >
      <Alert>{error}</Alert>
      {problems?.length ? (
        <ul className="list-disc space-y-1 pl-5">
          {problems.slice(0, 12).map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}

      {canBuild && versions.length ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const version = Number(f.get("version"));
            run(async () => onLink(await untilBuilt(() => buildVersion(id, version, target, f.get("docker") === "on"), lifetime.signal)));
          }}
        >
          <div className="flex flex-col gap-4">
            <div className="grid items-center gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.5fr_1.5fr]">
              <NativeSelect
                id={`${id}-build-version`}
                name="version"
                className="w-full"
                aria-label="Version to build"
                defaultValue={versions[0]}
              >
                {versions.map((n) => (
                  <NativeSelectOption key={n} value={n}>
                    {`v${n}`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                id={`${id}-build-target`}
                name="target"
                className="w-full"
                aria-label="Platform"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              >
                {BUILD_TARGETS.map((t) => (
                  <NativeSelectOption key={t.value} value={t.value}>
                    {t.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <div className="flex items-center gap-2">
                <Checkbox id={`${id}-build-docker`} name="docker" value="on" />
                <Label htmlFor={`${id}-build-docker`}>Docker bundle</Label>
              </div>
            </div>
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? "Building… (first builds take a minute)" : "Build & download"}
              </Button>
            </div>
          </div>
        </form>
      ) : versions.length === 0 ? (
        <p>Save a version first; builds are made from versions, not the draft.</p>
      ) : null}

      {last ? (
        <div role="status" className="flex flex-col gap-2 border bg-muted p-4">
          <p>
            {last.cached ? "Already built; " : "Built; "}your download has started.{" "}
            <TextLink external href={last.downloadUrl}>
              {last.build.filename}
            </TextLink>{" "}
            ·{" "}
            <TextLink external href={last.signatureUrl}>
              signature
            </TextLink>{" "}
            (links work until <LocalTime iso={last.expiresAt} />)
          </p>
          <p className="text-xs text-muted-foreground">Check it before you run it:</p>
          <CodeBlock className="bg-background">
            {`curl -fsSLO ${window.location.origin}/signing-key.pub\nminisign -Vm ${last.build.filename} -p signing-key.pub\nshasum -a 256 ${last.build.filename}   # ${last.build.sha256}`}
          </CodeBlock>
        </div>
      ) : null}

      {builds.length ? (
        <TableFrame>
          <Table aria-label="Builds">
            <TableHeader>
              <TableRow>
                <TableHead>Build</TableHead>
                <TableHead>SHA-256</TableHead>
                <TableHead>Built</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {builds.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <span className="font-mono text-xs">{b.version == null ? "draft" : `v${b.version}`}</span> {targetLabel(b)}
                    <div className="text-xs text-muted-foreground">
                      {b.filename} · {size(b.size)}
                    </div>
                  </TableCell>
                  <TableCell title={b.sha256}>
                    <span className="font-mono text-xs">{b.sha256.slice(0, 16)}…</span>
                  </TableCell>
                  <TableCell>
                    <LocalTime iso={b.createdAt} />
                    {b.createdBy ? ` · ${b.createdBy}` : ""}
                  </TableCell>
                  <TableCell>
                    {canBuild ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => run(async () => onLink(await buildLink(id, b.id)))}
                      >
                        Download again
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
      ) : null}
    </Panel>
  );
}
