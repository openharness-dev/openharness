"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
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
    <section className="card section">
      <h2>Builds</h2>
      <p>
        Build a saved version into a signed binary. Each download comes with a{" "}
        <a href="https://jedisct1.github.io/minisign/" target="_blank" rel="noreferrer">
          minisign
        </a>{" "}
        signature from this instance&apos;s{" "}
        <a href="/signing-key.pub" download>
          signing key
        </a>
        .
      </p>
      <Alert>{error}</Alert>
      {problems?.length ? (
        <ul className="problems">
          {problems.slice(0, 12).map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}

      {canBuild && versions.length ? (
        <form
          className="inline-form build-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const version = Number(f.get("version"));
            run(async () => onLink(await untilBuilt(() => buildVersion(id, version, target, f.get("docker") === "on"), lifetime.signal)));
          }}
        >
          <select name="version" aria-label="Version to build" defaultValue={versions[0]}>
            {versions.map((n) => (
              <option key={n} value={n}>
                v{n}
              </option>
            ))}
          </select>
          <select name="target" aria-label="Platform" value={target} onChange={(e) => setTarget(e.target.value)}>
            {BUILD_TARGETS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" name="docker" /> Docker bundle
          </label>
          <button className="btn" disabled={pending}>
            {pending ? "Building… (first builds take a minute)" : "Build & download"}
          </button>
        </form>
      ) : versions.length === 0 ? (
        <p className="empty">Save a version first; builds are made from versions, not the draft.</p>
      ) : null}

      {last ? (
        <div className="alert ok build-ready" role="status">
          <p>
            {last.cached ? "Already built; " : "Built; "}your download has started.{" "}
            <a href={last.downloadUrl}>{last.build.filename}</a> · <a href={last.signatureUrl}>signature</a> (links work
            until <LocalTime iso={last.expiresAt} />)
          </p>
          <p className="small">Check it before you run it:</p>
          <pre className="verify">
            {`curl -fsSLO ${window.location.origin}/signing-key.pub\nminisign -Vm ${last.build.filename} -p signing-key.pub\nshasum -a 256 ${last.build.filename}   # ${last.build.sha256}`}
          </pre>
        </div>
      ) : null}

      {builds.length ? (
        <div className="table-card">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Build</th>
                <th scope="col">SHA-256</th>
                <th scope="col">Built</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {builds.map((b) => (
                <tr key={b.id}>
                  <td>
                    <span className="mono">{b.version == null ? "draft" : `v${b.version}`}</span> {targetLabel(b)}
                    <div className="muted small">
                      {b.filename} · {size(b.size)}
                    </div>
                  </td>
                  <td className="mono small" title={b.sha256}>
                    {b.sha256.slice(0, 16)}…
                  </td>
                  <td className="muted">
                    <LocalTime iso={b.createdAt} />
                    {b.createdBy ? ` · ${b.createdBy}` : ""}
                  </td>
                  <td className="actions">
                    {canBuild ? (
                      <button
                        type="button"
                        className="btn secondary small"
                        disabled={pending}
                        onClick={() => run(async () => onLink(await buildLink(id, b.id)))}
                      >
                        Download again
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
