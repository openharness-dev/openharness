"use client";
// The harness editor (the builder, ported to Next.js). It edits a saved
// harness's draft: every change autosaves through a server action, carrying
// the revision it was based on, and is validated with the same Go checks
// that gate saving a version.
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  CircleHalfIcon,
  InfoIcon,
  RocketLaunchIcon,
  WarningCircleIcon,
  WarningIcon,
} from "@phosphor-icons/react/ssr";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Busy, LinkButton } from "@/components/page";
import { CodeBlock } from "@/components/code-block";
import { cn } from "@/lib/utils";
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
        <div className="flex flex-col gap-6 px-4 py-6 lg:px-6">
          {dialog}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b pb-4">
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <Link href="/harnesses">Harnesses</Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <Link href={`/harnesses/${harness.id}`}>{harness.name}</Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>Editor</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            {status === "saving" ? (
              <Busy className="text-xs">{statusText[status]}</Busy>
            ) : (
              <Badge variant={status === "conflict" || status === "error" ? "outline" : "secondary"}>{statusText[status]}</Badge>
            )}
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <Button type="button" variant="outline" size="sm" aria-pressed={showSpec} onClick={() => setShowSpec(!showSpec)}>
                Spec JSON
              </Button>
              <LinkButton variant="outline" size="sm" href={`/harnesses/${harness.id}`}>
                Versions & environments
              </LinkButton>
            </div>
          </div>

          {status === "conflict" ? (
            <Alert role="alert" className="border-foreground text-sm">
              <WarningIcon />
              <AlertDescription className="flex flex-col gap-3 text-sm text-foreground">
                <p>{`${conflictBy} saved a newer draft while you were editing. Autosave is paused.`}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" onClick={() => window.location.reload()}>
                    Load their draft
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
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
                </div>
              </AlertDescription>
            </Alert>
          ) : status === "error" ? (
            <Alert role="alert" className="border-foreground text-sm">
              <WarningIcon />
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-sm text-foreground">
                <p>{`Your changes are not saved: ${saveError}`}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void push(false)}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          ) : status === "readonly" ? (
            <Alert role="status" className="text-sm">
              <InfoIcon />
              <AlertDescription className="text-sm text-foreground">Your role can view this harness but not change it.</AlertDescription>
            </Alert>
          ) : null}

          <div
            className={cn(
              "grid grid-cols-1 items-start gap-8 lg:grid-cols-[14rem_minmax(0,1fr)]",
              showSpec && "xl:grid-cols-[14rem_minmax(0,1fr)_24rem]",
            )}
          >
            <nav
              className="max-h-72 overflow-y-auto lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)]"
              aria-label="Harness components"
            >
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <p className="px-2 font-mono text-xs tracking-wide text-muted-foreground uppercase">Components</p>
                  <StepList
                    steps={steps.slice(0, catalog.components.length)}
                    start={1}
                    currentId={step.id}
                    visited={visited}
                    byStep={byStep}
                    onSelect={goTo}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="px-2 font-mono text-xs tracking-wide text-muted-foreground uppercase">Ship</p>
                  <StepList steps={SHIP_STEPS} start={catalog.components.length + 1} currentId={step.id} visited={visited} byStep={{}} onSelect={goTo} />
                </div>
                <p className="px-2 text-xs text-muted-foreground" role="status">
                  {checkText}
                </p>
              </div>
            </nav>

            <div className="flex min-w-0 flex-col gap-8" id="main">
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <p className="font-mono text-xs tracking-wide text-muted-foreground uppercase">
                    Step {idx + 1} of {steps.length}
                  </p>
                  <h1 className="text-2xl font-semibold tracking-tight outline-none" id="ed-step-heading" tabIndex={-1}>
                    {step.title}
                  </h1>
                  {step.summary ? <p className="text-base text-muted-foreground">{step.summary}</p> : null}
                </div>
                {step.seam ? (
                  <p className="text-sm">
                    <span className="text-xs text-muted-foreground">Equivalent in DeepSeek Harness</span>{" "}
                    <code className="font-mono text-xs">{step.seam}</code>
                  </p>
                ) : null}
                {step.why ? (
                  <div className="flex flex-col gap-2 border bg-card p-4">
                    <p className="text-sm font-medium">Why it matters</p>
                    <p className="text-sm">{step.why}</p>
                  </div>
                ) : null}
              </div>

              {stepErrors.length && step.id !== "build" ? (
                <Callout kind="danger">
                  <strong>
                    {stepErrors.length} problem{stepErrors.length === 1 ? "" : "s"} in this component
                  </strong>
                  <ul className="list-disc space-y-1 pl-5">
                    {stepErrors.map((e) => (
                      <li key={e}>
                        <code className="font-mono text-xs">{e}</code>
                      </li>
                    ))}
                  </ul>
                </Callout>
              ) : null}

              <div className="flex flex-col gap-6">{Body ? <Body /> : null}</div>

              <div className="flex flex-wrap items-center gap-2 border-t pt-6">
                {idx > 0 ? (
                  <Button type="button" variant="outline" onClick={() => goTo(steps[idx - 1].id)}>
                    <ArrowLeftIcon data-icon="inline-start" />
                    {steps[idx - 1].title}
                  </Button>
                ) : null}
                {idx < steps.length - 1 ? (
                  <Button type="button" className="ml-auto" onClick={() => goTo(steps[idx + 1].id)}>
                    Next: {steps[idx + 1].title}
                    <ArrowRightIcon data-icon="inline-end" />
                  </Button>
                ) : (
                  // The last step: from a binary on your machine to an agent in your cloud.
                  <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                    <p className="text-xs text-muted-foreground">Runs a saved version in your own cloud account.</p>
                    <LinkButton href={`/deployments/new?harness=${harness.id}`}>
                      <RocketLaunchIcon data-icon="inline-start" />
                      Deploy to your cloud
                    </LinkButton>
                  </div>
                )}
              </div>
            </div>

            {showSpec ? (
              <aside
                className="max-h-[40rem] min-w-0 overflow-y-auto border bg-card lg:col-start-2 xl:sticky xl:top-4 xl:col-start-auto xl:max-h-[calc(100dvh-2rem)]"
                aria-label="Spec JSON"
              >
                <div className="flex flex-col gap-4 p-4">
                  <div className="flex flex-col gap-1">
                    <h2 className="text-sm font-semibold">Spec JSON</h2>
                    <p className="text-xs text-muted-foreground">live · read-only</p>
                  </div>
                  <CodeBlock>{JSON.stringify(spec, null, 2)}</CodeBlock>
                </div>
              </aside>
            ) : null}
          </div>
        </div>
      </ShipProvider>
    </EditorContext.Provider>
  );
}

const STEP_ICON = {
  invalid: WarningCircleIcon,
  current: CircleHalfIcon,
  complete: CheckCircleIcon,
  incomplete: CircleDashedIcon,
} as const;

/** One group of steps: an ordered list of buttons, each with an icon for
 *  its state. Steps are marked done when visited (not by position); a step
 *  with problems shows a warning and how many. */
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
    <ol start={start} className="flex flex-col">
      {steps.map((s, i) => {
        const n = start + i;
        const current = s.id === currentId;
        const errors = byStep[s.id]?.length ?? 0;
        const state = errors > 0 ? "invalid" : current ? "current" : visited.has(s.id) ? "complete" : "incomplete";
        const Icon = STEP_ICON[state];
        return (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onSelect(s.id)}
              aria-current={current ? "step" : undefined}
              aria-label={`Step ${n}: ${s.title}${errors ? `, ${errors} problem${errors === 1 ? "" : "s"}` : ""}`}
              className={cn(
                "flex w-full items-start gap-2 border-l-2 border-transparent px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-1 focus-visible:ring-ring",
                current ? "border-foreground bg-muted font-medium" : state === "incomplete" && "text-muted-foreground",
              )}
            >
              <Icon className="mt-0.5 size-4 shrink-0" weight={errors ? "fill" : "regular"} aria-hidden="true" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{s.title}</span>
                {errors ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {errors} problem{errors === 1 ? "" : "s"}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
