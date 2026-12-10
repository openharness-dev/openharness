"use client";
import type { ReactNode } from "react";
import type { Spec } from "@/lib/spec.generated";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Field, RadioCards, Section, Wide, useEditor } from "../fields";
import { HOOK_EVENT_INFO } from "./hooks";

// The diagram's boxes: a node, a hook point (dashed until a hook is
// configured there), and the shaded planning / tool boxes.
const NODE = "inline-flex flex-col gap-0.5 border border-muted-foreground bg-card px-3 py-2";
const ROW = "flex flex-wrap items-center gap-2";
const MUTED = "text-muted-foreground";

/** The lifecycle of one request, with hook points and live numbers. */
function LoopDiagram({ s }: { s: Spec }) {
  const l = s.loop;
  const counts: Record<string, number> = {};
  for (const hk of s.hooks) counts[hk.event] = (counts[hk.event] ?? 0) + 1;
  const guardIn = s.guardrails.inputRules.length + (s.guardrails.redactPII ? 1 : 0);
  const guardOut = s.guardrails.outputRules.length + (s.guardrails.redactPII ? 1 : 0);
  const rules = (n: number) => (n ? `${n} rule${n === 1 ? "" : "s"}` : "none");

  const hook = (ev: string) => (
    <span
      key={ev}
      className={cn(
        NODE,
        "flex-row items-center gap-2",
        counts[ev] ? "border-solid border-foreground text-foreground" : "border-dashed text-muted-foreground",
      )}
      title={HOOK_EVENT_INFO[ev]}
    >
      <code className="font-mono text-xs">{ev}</code>
      {counts[ev] ? <Badge>{counts[ev]}</Badge> : null}
    </span>
  );
  const node = (label: string, sub?: string, extra = "") => (
    <span key={label} className={cn(NODE, extra)}>
      <span>{label}</span>
      {sub ? <span className={cn(MUTED, "font-mono text-xs")}>{sub}</span> : null}
    </span>
  );
  const flow = (...items: (ReactNode | false)[]) =>
    items
      .filter(Boolean)
      .flatMap((it, i) => (i ? [<span key={`a${i}`} className={MUTED} aria-hidden="true">→</span>, it] : [it]));

  return (
    <div className="flex flex-col gap-4 overflow-x-auto text-sm" role="img" aria-label="Agent loop lifecycle diagram">
      <div className={ROW}>
        {flow(
          node("request"),
          node("input guardrails", rules(guardIn)),
          hook("turn_start"),
          l.strategy === "plan_execute" && node("plan", "planning call", "bg-muted"),
          <div
            key="loop"
            className={cn("flex flex-col gap-2 p-3", l.strategy === "single_shot" ? "border border-muted-foreground" : "border-2 border-foreground")}
          >
            <span className="font-mono text-xs">
              {l.strategy === "single_shot" ? "one model call" : `repeat ≤ ${l.maxSteps} steps · ≤ ${l.maxToolCalls} tool calls · ${l.timeBudgetSec}s`}
            </span>
            <div className={ROW}>{flow(hook("pre_step"), node("model call", s.model.model || "model", "border-foreground"))}</div>
            {l.strategy !== "single_shot" ? (
              <div className="flex flex-col gap-2 border border-muted-foreground bg-muted p-3">
                <span className={cn(MUTED, "font-mono text-xs")}>for each tool call{s.tools.parallel ? ` (≤${s.tools.maxParallel} in parallel)` : ""}</span>
                <div className={ROW}>
                  {flow(hook("pre_tool"), node("permission check", `${s.permissions.defaultPolicy} by default`), node("execute"), hook("post_tool"))}
                </div>
              </div>
            ) : null}
          </div>,
          l.selfCheck.enabled && node("self-check", `≤ ${l.selfCheck.maxRevisions} revision${l.selfCheck.maxRevisions === 1 ? "" : "s"}`, "bg-muted"),
          node("output guardrails", rules(guardOut)),
          hook("turn_end"),
          node("response"),
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-dashed pt-3">
        {hook("on_error")}
        <span className="text-xs text-muted-foreground">
          fires on any model or tool error · on tool error: {l.onToolError} · at limits: {l.onMaxSteps}
        </span>
      </div>
    </div>
  );
}

export function LoopStep() {
  const { spec } = useEditor();
  const l = spec.loop;
  return (
    <>
      <Section title="Lifecycle of one request" desc="Highlighted events are where hooks fire. A number shows how many hooks you have configured there.">
        <Wide>
          <LoopDiagram s={spec} />
        </Wide>
      </Section>
      <Section title="Strategy">
        <RadioCards
          path="loop.strategy"
          label="Loop driver"
          options={[
            { value: "react", title: "ReAct", desc: "Think, call tools, observe, repeat until the model answers. The default for tool-using agents." },
            { value: "plan_execute", title: "Plan, then execute", desc: "One planning call writes a numbered plan first; the ReAct loop then follows it." },
            { value: "single_shot", title: "Single shot", desc: "One model call, no tool loop. Lowest latency; a smarter prompt proxy." },
          ]}
        />
        <Field path="loop.planningPrompt" label="Planning prompt" type="textarea" rows={3} dim={l.strategy !== "plan_execute"} dimNote="Only used by plan, then execute." />
      </Section>
      <Section title="Limits">
        <Field path="loop.maxSteps" label="Max steps" type="number" min={1} help="Model calls per request." />
        <Field path="loop.maxToolCalls" label="Max tool calls" type="number" min={0} help="Across all steps in a request." />
        <Field path="loop.timeBudgetSec" label="Time budget" type="number" suffix="sec" min={0} help="Wall clock for the whole loop." />
        <Field path="loop.onToolError" label="On tool error" type="select" options={[["continue", "continue — show the error to the model"], ["stop", "stop — end the turn with an error"]]} />
        <Field path="loop.onMaxSteps" label="On hitting a limit" type="select" options={[["summarize", "summarize — final answer from what it has"], ["error", "error — return an error to the client"]]} />
      </Section>
      <Section title="Self-check" desc="Before replying, the agent reviews its draft and may revise it.">
        <Field path="loop.selfCheck.enabled" label="Enable self-check" type="toggle" />
        <Field path="loop.selfCheck.maxRevisions" label="Max revisions" type="number" min={0} dim={!l.selfCheck.enabled} />
        <Field path="loop.selfCheck.prompt" label="Review prompt" type="textarea" rows={4} dim={!l.selfCheck.enabled} help="Reply APPROVED to keep the draft, or return the corrected answer." />
      </Section>
    </>
  );
}
