"use client";
// The harness editor (the builder, ported to Next.js). It edits a saved
// harness's draft: every change autosaves through a server action, carrying
// the revision it was based on, and is validated with the same Go checks
// that gate saving a version.
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ActionableNotification,
  Breadcrumb,
  BreadcrumbItem,
  Button,
  CodeSnippet,
  InlineLoading,
  InlineNotification,
  ListItem,
  ProgressIndicator,
  ProgressStep,
  Stack,
  Tag,
  Tile,
  UnorderedList,
} from "@carbon/react";
import { useConfirm } from "@/components/form";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Spec } from "@/lib/spec.generated";
import { saveDraft, validateSpec } from "@/app/(app)/harnesses/actions";
import { Callout, Editor as EditorContext, type Catalog } from "./fields";
import { normalizeSpec } from "./spec-path";
import { stepOfError } from "./errors";
import { BuildStep, ShipProvider, TestStep } from "./steps/ship";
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
  test: TestStep,
  build: BuildStep,
};

const SHIP_STEPS = [
  { id: "test", title: "Test", summary: "Spin up a live instance of this exact spec and chat with it.", seam: "", why: "" },
  { id: "build", title: "Build & download", summary: "Validate the spec, compile a self-contained binary for your target, and run it anywhere.", seam: "", why: "" },
];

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
  const [validationDown, setValidationDown] = useState(false);
  const [validateTick, setValidateTick] = useState(0);
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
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

  // Validate with the Go checks shortly after each edit. Only the newest
  // answer counts (an older, slower one can't overwrite it). If the checker
  // can't be reached, say so and try again shortly instead of showing
  // "Checking…" forever; building isn't blocked on it (the build re-checks).
  const validateSeq = useRef(0);
  useEffect(() => {
    const seq = ++validateSeq.current;
    const t = setTimeout(async () => {
      const res = await validateSpec(spec).catch(() => ({ error: "unreachable" }));
      if (seq !== validateSeq.current) return;
      if ("errors" in res) {
        setErrors(res.errors);
        setValidationDown(false);
      } else {
        setErrors([]);
        setValidationDown(true);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [spec, validateTick]);
  useEffect(() => {
    if (!validationDown) return;
    const t = setTimeout(() => setValidateTick((n) => n + 1), 8000);
    return () => clearTimeout(t);
  }, [validationDown, validateTick]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (harness.canWrite && ["unsaved", "saving", "conflict", "error"].includes(status)) e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [status, harness.canWrite]);

  // In-app links (breadcrumbs, the sidebar) don't trigger beforeunload, so
  // catch them: save pending edits first, and ask before leaving if saving
  // is failing or blocked by a conflict.
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    if (!harness.canWrite) return;
    const onClick = async (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      const st = statusRef.current;
      const dirty = JSON.stringify(specRef.current) !== lastSaved.current;
      if (st === "conflict" || st === "error") {
        e.preventDefault();
        e.stopPropagation();
        const ok = await confirm({
          title: "Leave without saving?",
          body: <p>Your latest changes aren&apos;t saved{st === "conflict" ? " because someone else saved a newer draft" : ""}. They&apos;re lost if you leave.</p>,
          confirmLabel: "Leave anyway",
          danger: true,
        });
        if (ok) router.push(url.pathname + url.search + url.hash);
        return;
      }
      if (dirty || st === "saving" || st === "unsaved") {
        e.preventDefault();
        e.stopPropagation();
        await push(false);
        // Wait for an in-flight save to settle (push returns early then).
        for (let i = 0; i < 50 && inflight.current; i++) await new Promise((r) => setTimeout(r, 100));
        if (statusRef.current === "saved" || JSON.stringify(specRef.current) === lastSaved.current) {
          router.push(url.pathname + url.search + url.hash);
        }
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [harness.canWrite, push, router, confirm]);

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

  const ctx = useMemo(
    () => ({
      spec,
      update,
      readOnly: !harness.canWrite,
      goTo,
      catalog,
      errors,
      harnessId: harness.id,
      saved: status === "saved" || status === "readonly",
      status,
      validationDown,
    }),
    [spec, update, harness.canWrite, goTo, catalog, errors, harness.id, status, validationDown],
  );

  // ------------------------------------------------------------ errors
  const byStep: Record<string, string[]> = {};
  for (const e of errors ?? []) (byStep[stepOfError(e)] ??= []).push(e);
  const stepErrors = byStep[step.id] ?? [];
  const Body = STEP_EDITORS[step.id];

  const statusText: Record<Status, string> = {
    saved: "Saved",
    unsaved: "Unsaved changes",
    saving: "Saving…",
    conflict: "Not saved",
    error: "Not saved",
    readonly: "Read-only",
  };

  const checkText = validationDown
    ? "Couldn't check the spec right now. Retrying…"
    : errors == null
      ? "Checking spec…"
      : errors.length
        ? `${errors.length} problem${errors.length === 1 ? "" : "s"} to fix before saving a version.`
        : "Spec is valid.";

  return (
    <EditorContext.Provider value={ctx}>
      <ShipProvider>
        <div className="editor">
          {dialog}
          <div className="editor-bar">
            <Breadcrumb noTrailingSlash>
              <BreadcrumbItem>
                <Link href="/harnesses">Harnesses</Link>
              </BreadcrumbItem>
              <BreadcrumbItem>
                <Link href={`/harnesses/${harness.id}`}>{harness.name}</Link>
              </BreadcrumbItem>
              <BreadcrumbItem isCurrentPage>Editor</BreadcrumbItem>
            </Breadcrumb>
            {status === "saving" ? (
              <InlineLoading status="active" description={statusText[status]} />
            ) : (
              <Tag size="sm" type={status === "conflict" || status === "error" ? "outline" : "gray"}>
                {statusText[status]}
              </Tag>
            )}
            <Stack orientation="horizontal" gap={3}>
              <Button kind="tertiary" size="sm" aria-pressed={showSpec} onClick={() => setShowSpec(!showSpec)}>
                Spec JSON
              </Button>
              <Button as={Link} kind="tertiary" size="sm" href={`/harnesses/${harness.id}`}>
                Versions & environments
              </Button>
            </Stack>
          </div>

          {status === "conflict" ? (
            <InlineNotification
              kind="error"
              lowContrast
              hideCloseButton
              role="alert"
              subtitle={`${conflictBy} saved a newer draft while you were editing. Autosave is paused.`}
            >
              <Stack orientation="horizontal" gap={3}>
                <Button size="sm" onClick={() => window.location.reload()}>
                  Load their draft
                </Button>
                <Button
                  kind="tertiary"
                  size="sm"
                  onClick={async () => {
                    const ok = await confirm({
                      title: "Overwrite their draft with yours?",
                      body: <p>{conflictBy}&apos;s changes are lost unless they saved them as a version.</p>,
                      confirmLabel: "Overwrite with mine",
                      danger: true,
                    });
                    if (ok) void push(true);
                  }}
                >
                  Overwrite with mine
                </Button>
              </Stack>
            </InlineNotification>
          ) : status === "error" ? (
            <ActionableNotification
              inline
              kind="error"
              lowContrast
              hideCloseButton
              hasFocus={false}
              role="alert"
              subtitle={`Your changes are not saved: ${saveError}`}
              actionButtonLabel="Retry"
              onActionButtonClick={() => void push(false)}
            />
          ) : status === "readonly" ? (
            <InlineNotification kind="info" lowContrast hideCloseButton role="status" subtitle="Your role can view this harness but not change it." />
          ) : null}

          <div className={`editor-layout${showSpec ? " editor-layout--spec" : ""}`}>
            <nav className="editor-steps" aria-label="Harness components">
              <Stack gap={5}>
                <p className="cds--type-label-01">Components</p>
                <StepList
                  steps={steps.slice(0, catalog.components.length)}
                  start={1}
                  currentId={step.id}
                  visited={visited}
                  byStep={byStep}
                  onSelect={goTo}
                />
                <p className="cds--type-label-01">Ship</p>
                <StepList steps={SHIP_STEPS} start={catalog.components.length + 1} currentId={step.id} visited={visited} byStep={{}} onSelect={goTo} />
                <p className="cds--type-helper-text-01" role="status">
                  {checkText}
                </p>
              </Stack>
            </nav>

            <div className="editor-main" id="main">
              <Stack gap={7}>
                <Stack gap={5}>
                  <Stack gap={3}>
                    <p className="cds--type-label-01">
                      Step {idx + 1} of {steps.length}
                    </p>
                    <h1 className="cds--type-productive-heading-05" id="ed-step-heading" tabIndex={-1}>
                      {step.title}
                    </h1>
                    {step.summary ? <p className="cds--type-body-long-02">{step.summary}</p> : null}
                  </Stack>
                  {step.seam ? (
                    <p className="cds--type-body-compact-01">
                      <span className="cds--type-label-01">Equivalent in DeepSeek Harness</span> <code>{step.seam}</code>
                    </p>
                  ) : null}
                  {step.why ? (
                    <Tile>
                      <Stack gap={3}>
                        <p className="cds--type-heading-compact-01">Why it matters</p>
                        <p className="cds--type-body-long-01">{step.why}</p>
                      </Stack>
                    </Tile>
                  ) : null}
                </Stack>

                {stepErrors.length && step.id !== "build" ? (
                  <Callout kind="danger">
                    <strong>
                      {stepErrors.length} problem{stepErrors.length === 1 ? "" : "s"} in this component
                    </strong>
                    <UnorderedList>
                      {stepErrors.map((e) => (
                        <ListItem key={e}>
                          <code>{e}</code>
                        </ListItem>
                      ))}
                    </UnorderedList>
                  </Callout>
                ) : null}

                <Stack gap={6}>{Body ? <Body /> : null}</Stack>

                <Stack orientation="horizontal" gap={3}>
                  {idx > 0 ? (
                    <Button kind="secondary" onClick={() => goTo(steps[idx - 1].id)}>
                      ← {steps[idx - 1].title}
                    </Button>
                  ) : null}
                  {idx < steps.length - 1 ? (
                    <Button onClick={() => goTo(steps[idx + 1].id)}>
                      Next: {steps[idx + 1].title} →
                    </Button>
                  ) : null}
                </Stack>
              </Stack>
            </div>

            {showSpec ? (
              <aside className="editor-spec" aria-label="Spec JSON">
                <Tile>
                  <Stack gap={5}>
                    <Stack gap={2}>
                      <h2 className="cds--type-productive-heading-03">Spec JSON</h2>
                      <p className="cds--type-helper-text-01">live · read-only</p>
                    </Stack>
                    <CodeSnippet type="multi" feedback="Copied" copyButtonDescription="Copy" maxCollapsedNumberOfRows={0} aria-label="Spec JSON">
                      {JSON.stringify(spec, null, 2)}
                    </CodeSnippet>
                  </Stack>
                </Tile>
              </aside>
            ) : null}
          </div>
        </div>
      </ShipProvider>
    </EditorContext.Provider>
  );
}

/** One group of steps as Carbon's vertical progress indicator. Steps are
 *  marked done when visited (not by position), so the indicator's own
 *  index-based marking is turned off (currentIndex -1) and each step says
 *  whether it is current, visited or has problems. */
function StepList({
  steps,
  start,
  currentId,
  visited,
  byStep,
  onSelect,
}: {
  steps: { id: string; title: string }[];
  start: number;
  currentId: string;
  visited: Set<string>;
  byStep: Record<string, string[]>;
  onSelect: (id: string) => void;
}) {
  return (
    <ProgressIndicator vertical currentIndex={-1} onChange={(i) => onSelect(steps[i].id)}>
      {steps.map((s, i) => {
        const n = start + i;
        const current = s.id === currentId;
        const errors = byStep[s.id]?.length ?? 0;
        return (
          <ProgressStep
            key={s.id}
            label={s.title}
            secondaryLabel={errors ? `${errors} problem${errors === 1 ? "" : "s"}` : undefined}
            current={current}
            complete={visited.has(s.id) && !current}
            invalid={errors > 0}
            aria-current={current ? "step" : undefined}
            aria-label={`Step ${n}: ${s.title}${errors ? `, ${errors} problem${errors === 1 ? "" : "s"}` : ""}`}
          />
        );
      })}
    </ProgressIndicator>
  );
}
