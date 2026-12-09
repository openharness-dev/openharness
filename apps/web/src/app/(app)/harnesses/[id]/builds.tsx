"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Button,
  Checkbox,
  CodeSnippet,
  Column,
  Grid,
  Layer,
  Link,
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
  Tile,
  UnorderedList,
} from "@carbon/react";
import { Panel } from "@/components/carbon";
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
          <Link href="https://jedisct1.github.io/minisign/" target="_blank" rel="noreferrer" inline>
            minisign
          </Link>{" "}
          signature from this instance&apos;s{" "}
          <Link href="/signing-key.pub" download inline>
            signing key
          </Link>
          .
        </>
      }
    >
      <Alert>{error}</Alert>
      {problems?.length ? (
        <UnorderedList>
          {problems.slice(0, 12).map((p) => (
            <ListItem key={p}>{p}</ListItem>
          ))}
        </UnorderedList>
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
          <Stack gap={5}>
            <Grid narrow>
              <Column lg={4} md={2} sm={4}>
                <Select id={`${id}-build-version`} name="version" hideLabel labelText="Version to build" defaultValue={versions[0]}>
                  {versions.map((n) => (
                    <SelectItem key={n} value={n} text={`v${n}`} />
                  ))}
                </Select>
              </Column>
              <Column lg={6} md={3} sm={4}>
                <Select
                  id={`${id}-build-target`}
                  name="target"
                  hideLabel
                  labelText="Platform"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  {BUILD_TARGETS.map((t) => (
                    <SelectItem key={t.value} value={t.value} text={t.label} />
                  ))}
                </Select>
              </Column>
              <Column lg={6} md={3} sm={4}>
                <Checkbox id={`${id}-build-docker`} name="docker" labelText="Docker bundle" />
              </Column>
            </Grid>
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? "Building… (first builds take a minute)" : "Build & download"}
              </Button>
            </div>
          </Stack>
        </form>
      ) : versions.length === 0 ? (
        <p className="cds--type-body-long-01">Save a version first; builds are made from versions, not the draft.</p>
      ) : null}

      {last ? (
        <Layer>
          <Tile role="status">
            <Stack gap={3}>
              <p className="cds--type-body-short-01">
                {last.cached ? "Already built; " : "Built; "}your download has started.{" "}
                <Link href={last.downloadUrl} inline>
                  {last.build.filename}
                </Link>{" "}
                ·{" "}
                <Link href={last.signatureUrl} inline>
                  signature
                </Link>{" "}
                (links work until <LocalTime iso={last.expiresAt} />)
              </p>
              <p className="cds--type-helper-text-01">Check it before you run it:</p>
              <CodeSnippet type="multi" feedback="Copied">
                {`curl -fsSLO ${window.location.origin}/signing-key.pub\nminisign -Vm ${last.build.filename} -p signing-key.pub\nshasum -a 256 ${last.build.filename}   # ${last.build.sha256}`}
              </CodeSnippet>
            </Stack>
          </Tile>
        </Layer>
      ) : null}

      {builds.length ? (
        <TableContainer>
          <Table aria-label="Builds">
            <TableHead>
              <TableRow>
                <TableHeader>Build</TableHeader>
                <TableHeader>SHA-256</TableHeader>
                <TableHeader>Built</TableHeader>
                <TableHeader>
                  <span className="cds--visually-hidden">Actions</span>
                </TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {builds.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <span className="cds--type-code-01">{b.version == null ? "draft" : `v${b.version}`}</span> {targetLabel(b)}
                    <div className="cds--type-label-01">
                      {b.filename} · {size(b.size)}
                    </div>
                  </TableCell>
                  <TableCell title={b.sha256}>
                    <span className="cds--type-code-01">{b.sha256.slice(0, 16)}…</span>
                  </TableCell>
                  <TableCell>
                    <LocalTime iso={b.createdAt} />
                    {b.createdBy ? ` · ${b.createdBy}` : ""}
                  </TableCell>
                  <TableCell>
                    {canBuild ? (
                      <Button
                        kind="tertiary"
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
        </TableContainer>
      ) : null}
    </Panel>
  );
}
