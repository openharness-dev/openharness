"use client";
// The harness editor (the builder, ported to Next.js). It edits a saved
// harness's draft: every change autosaves through a server action, carrying
// the revision it was based on, and is validated with the same Go checks
// that gate saving a version.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Spec } from "@/lib/spec.generated";
import { saveDraft, validateSpec } from "@/app/(app)/harnesses/actions";
import { Callout, Editor as EditorContext, type Catalog } from "./fields";
import { normalizeSpec } from "./spec-path";
import { IdentityStep } from "./steps/identity";
import { ModelStep } from "./steps/model";
import { PromptStep } from "./steps/prompt";
import { ToolsStep } from "./steps/tools";
import { ContextStep, MemoryStep, ObservabilityStep, SessionsStep, SkillsStep } from "./steps/simple";
import { LoopStep } from "./steps/loop";
import { GuardrailsStep, PermissionsStep, SubagentsStep } from "./steps/agents-permissions";
import { HooksStep } from "./steps/hooks";

type Status = "saved" | "unsaved" | "saving" | "conflict" | "error" | "readonly";

const STEP_EDITORS: Record<string, () => ReactNode> = {
  identity: IdentityStep,
  model: ModelStep,
  prompt: PromptStep,
  tools: ToolsStep,
  skills: SkillsStep,
  memory: MemoryStep,
  sessions: SessionsStep,
  context: ContextStep,
  loop: LoopStep,
  subagents: SubagentsStep,
  permissions: PermissionsStep,
  guardrails: GuardrailsStep,
  hooks: HooksStep,
  observability: ObservabilityStep,
};

const SHIP_STEPS = [
  { id: "test", title: "Test", summary: "Spin up an in-process instance of this exact spec and chat with it.", seam: "", why: "" },
  { id: "build", title: "Build & download", summary: "Validate the spec, compile a self-contained binary for your target, and run it anywhere.", seam: "", why: "" },
];

// Validation messages start with the spec field they are about.
const ERROR_PREFIX_TO_STEP: Record<string, string> = {
  version: "identity", name: "identity", description: "identity", server: "identity",
  model: "model", prompt: "prompt", tools: "tools", skills: "skills", memory: "memory",
  sessions: "sessions", context: "context", loop: "loop", subagents: "subagents",
  permissions: "permissions", guardrails: "guardrails", hooks: "hooks", observability: "observability",
};
const stepOfError = (msg: string) => ERROR_PREFIX_TO_STEP[/^([a-zA-Z]+)/.exec(msg)?.[1] ?? ""] ?? "identity";

export function HarnessEditor({
  harness,
  draft,
  catalog,
}: {
  harness: { id: string; name: string; revision: number; canWrite: boolean };
  draft: unknown;
  catalog: Catalog;
}) {
  const initial = useMemo(() => normalizeSpec(catalog.defaults, draft), [catalog.defaults, draft]);
  const [spec, setSpec] = useState<Spec>(initial);
  const [status, setStatus] = useState<Status>(harness.canWrite ? "saved" : "readonly");
  const [saveError, setSaveError] = useState("");
  const [conflictBy, setConflictBy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[] | null>(null);
  const [showSpec, setShowSpec] = useState(false);
  const [stepId, setStepId] = useState(catalog.components[0]?.id ?? "identity");
  const [visited, setVisited] = useState<Set<string>>(() => new Set([catalog.components[0]?.id ?? "identity"]));

  const revision = useRef(harness.revision);
  const lastSaved = useRef(JSON.stringify(initial));
  const inflight = useRef(false);
  const again = useRef(false);
  const specRef = useRef(spec);
  useEffect(() => {
    specRef.current = spec;
  }, [spec]);

  const steps = useMemo(
    () => [...catalog.components.map((c) => ({ id: c.id, title: c.title, summary: c.summary, seam: c.seam, why: c.why })), ...SHIP_STEPS],
    [catalog.components],
  );
  const idx = Math.max(0, steps.findIndex((s) => s.id === stepId));
  const step = steps[idx];

  // ------------------------------------------------------------ saving
  const push = useCallback(
    async (force: boolean) => {
      if (inflight.current) {
        again.current = true;
        return;
      }
      const body = JSON.stringify(specRef.current);
      if (!force && body === lastSaved.current) {
        setStatus("saved");
        return;
      }
      inflight.current = true;
      setStatus("saving");
      try {
        const res = await saveDraft(harness.id, specRef.current, revision.current, force);
        if (res.ok) {
          revision.current = res.revision;
          lastSaved.current = body;
          setStatus(JSON.stringify(specRef.current) === body ? "saved" : "unsaved");
          setConflictBy(null);
        } else if (res.conflict) {
          setConflictBy(res.conflict.updatedBy ?? "Someone");
          setStatus("conflict");
        } else {
          setSaveError(res.error);
          setStatus("error");
        }
      } catch {
        setSaveError("Network error");
        setStatus("error");
      } finally {
        inflight.current = false;
        if (again.current) {
          again.current = false;
          void push(false);
        }
      }
    },
    [harness.id],
  );

  // Autosave about a second after the last edit (unless read-only or in conflict).
  useEffect(() => {
    if (!harness.canWrite || status === "conflict") return;
    if (JSON.stringify(spec) === lastSaved.current) return;
    setStatus((s) => (s === "saving" ? s : "unsaved"));
    const t = setTimeout(() => void push(false), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec]);

  // Validate with the Go checks shortly after each edit.
  useEffect(() => {
    const t = setTimeout(async () => {
      const res = await validateSpec(spec).catch(() => ({ error: "unreachable" }));
      setErrors("errors" in res ? res.errors : null);
    }, 600);
    return () => clearTimeout(t);
  }, [spec]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (harness.canWrite && ["unsaved", "saving", "conflict", "error"].includes(status)) e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [status, harness.canWrite]);

  const update = useCallback(
    (fn: (d: Spec) => void) => {
      if (!harness.canWrite) return;
      setSpec((prev) => {
        const d = structuredClone(prev);
        fn(d);
        return d;
      });
    },
    [harness.canWrite],
  );

  const goTo = useCallback((id: string) => {
    setStepId(id);
    setVisited((v) => new Set(v).add(id));
    document.getElementById("ed-step-heading")?.focus();
    window.scrollTo({ top: 0 });
  }, []);

  const ctx = useMemo(() => ({ spec, update, readOnly: !harness.canWrite, goTo, catalog }), [spec, update, harness.canWrite, goTo, catalog]);

  // ------------------------------------------------------------ errors
  const byStep: Record<string, string[]> = {};
  for (const e of errors ?? []) (byStep[stepOfError(e)] ??= []).push(e);
  const stepErrors = byStep[step.id] ?? [];
  const Body = STEP_EDITORS[step.id];
  const classic = `/build?harness=${harness.id}`;

  const statusText: Record<Status, string> = {
    saved: "Saved",
    unsaved: "Unsaved changes",
    saving: "Saving…",
    conflict: "Not saved",
    error: "Not saved",
    readonly: "Read-only",
  };

  return (
    <EditorContext.Provider value={ctx}>
      <div className="editor">
        <div className="ed-bar">
          <p className="crumbs">
            <Link href="/harnesses">Harnesses</Link> / <Link href={`/harnesses/${harness.id}`}>{harness.name}</Link> / Editor
          </p>
          <span className={`ed-status ed-status-${status}`} role="status">
            {statusText[status]}
          </span>
          <span className="ed-bar-actions">
            <button type="button" className="btn secondary small" aria-pressed={showSpec} onClick={() => setShowSpec(!showSpec)}>
              Spec JSON
            </button>
            <Link className="btn secondary small" href={`/harnesses/${harness.id}`}>
              Versions & environments
            </Link>
          </span>
        </div>

        {status === "conflict" ? (
          <div className="ed-banner" role="alert">
            <span>{conflictBy} saved a newer draft while you were editing. Autosave is paused.</span>
            <button type="button" className="btn small" onClick={() => window.location.reload()}>
              Load their draft
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => {
                if (confirm("Replace their draft with yours? Their changes are lost unless they saved a version.")) void push(true);
              }}
            >
              Overwrite with mine
            </button>
          </div>
        ) : status === "error" ? (
          <div className="ed-banner" role="alert">
            <span>Your changes are not saved: {saveError}</span>
            <button type="button" className="btn small" onClick={() => void push(false)}>
              Retry
            </button>
          </div>
        ) : status === "readonly" ? (
          <div className="ed-banner ed-banner-info">
            <span>Your role can view this harness but not change it.</span>
          </div>
        ) : null}

        <div className={`ed-layout${showSpec ? " with-spec" : ""}`}>
          <nav className="ed-side" aria-label="Harness components">
            <p className="side-label">Components</p>
            <ol className="ed-steps">
              {steps.slice(0, catalog.components.length).map((s, i) => (
                <StepButton key={s.id} n={i + 1} title={s.title} current={s.id === step.id} visited={visited.has(s.id)} errors={byStep[s.id]?.length ?? 0} onClick={() => goTo(s.id)} />
              ))}
            </ol>
            <p className="side-label">Ship</p>
            <ol className="ed-steps" start={catalog.components.length + 1}>
              {SHIP_STEPS.map((s, i) => (
                <StepButton key={s.id} n={catalog.components.length + i + 1} title={s.title} current={s.id === step.id} visited={visited.has(s.id)} errors={0} onClick={() => goTo(s.id)} />
              ))}
            </ol>
            <p className={`small side-foot ${errors == null ? "muted" : errors.length ? "err-text" : ""}`}>
              {errors == null ? "Checking spec…" : errors.length ? `${errors.length} problem${errors.length === 1 ? "" : "s"} to fix before saving a version.` : "Spec is valid."}
            </p>
          </nav>

          <main className="ed-main" id="main">
            <header className="ed-step-header">
              <p className="ed-step-count mono">
                Step {idx + 1} of {steps.length}
              </p>
              <h1 className="ed-step-title" id="ed-step-heading" tabIndex={-1}>
                {step.title}
              </h1>
              {step.summary ? <p className="ed-step-summary">{step.summary}</p> : null}
              {step.seam ? (
                <p className="seam-chip">
                  <span className="seam-label">Equivalent in DeepSeek Harness</span>
                  <code>{step.seam}</code>
                </p>
              ) : null}
              {step.why ? (
                <div className="why">
                  <span className="why-label">Why it matters</span>
                  <p>{step.why}</p>
                </div>
              ) : null}
            </header>

            {stepErrors.length ? (
              <Callout kind="danger">
                <strong>
                  {stepErrors.length} problem{stepErrors.length === 1 ? "" : "s"} in this component
                </strong>
                <ul className="err-list">
                  {stepErrors.map((e) => (
                    <li key={e} className="mono small">
                      {e}
                    </li>
                  ))}
                </ul>
              </Callout>
            ) : null}

            <div className="ed-step-body">
              {Body ? (
                <Body />
              ) : (
                <section className="ed-card">
                  <h2 className="ed-card-title">Not in the new editor yet</h2>
                  <p className="ed-card-desc">
                    This step is still being moved over. Edit it in the classic builder, which works on the same saved draft
                    (reload this page afterwards to see the changes).
                  </p>
                  <a className="btn" href={classic}>
                    Open {step.title} in the classic builder ↗
                  </a>
                </section>
              )}
            </div>

            <footer className="ed-step-nav">
              {idx > 0 ? (
                <button type="button" className="btn secondary" onClick={() => goTo(steps[idx - 1].id)}>
                  ← {steps[idx - 1].title}
                </button>
              ) : (
                <span />
              )}
              {idx < steps.length - 1 ? (
                <button type="button" className="btn" onClick={() => goTo(steps[idx + 1].id)}>
                  Next: {steps[idx + 1].title} →
                </button>
              ) : (
                <span />
              )}
            </footer>
          </main>

          {showSpec ? (
            <aside className="ed-spec" aria-label="Spec JSON">
              <div className="ed-spec-head">
                <h2 className="ed-card-title">Spec JSON</h2>
                <span className="muted small">live · read-only</span>
              </div>
              <pre className="mono" tabIndex={0}>
                {JSON.stringify(spec, null, 2)}
              </pre>
            </aside>
          ) : null}
        </div>
      </div>
    </EditorContext.Provider>
  );
}

function StepButton({
  n,
  title,
  current,
  visited,
  errors,
  onClick,
}: {
  n: number;
  title: string;
  current: boolean;
  visited: boolean;
  errors: number;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={`ed-step-btn${current ? " current" : ""}${errors ? " has-errors" : ""}`}
        aria-current={current ? "step" : undefined}
        aria-label={`Step ${n}: ${title}${errors ? `, ${errors} problem${errors === 1 ? "" : "s"}` : ""}`}
        onClick={onClick}
      >
        <span className="step-num mono">{String(n).padStart(2, "0")}</span>
        <span className="step-title">{title}</span>
        <span className="step-state" aria-hidden="true">
          {errors ? <span className="err-badge">{errors}</span> : visited && !current ? "✓" : null}
        </span>
      </button>
    </li>
  );
}
