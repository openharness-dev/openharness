"use client";
// Skills, Memory, Sessions, Context management and Observability.
import type { Skill } from "@/lib/spec.generated";
import { Stack } from "@carbon/react";
import { Callout, Field, Half, ListEditor, RadioCards, Section, nameCheck, useEditor } from "../fields";

export function SkillsStep() {
  return (
    <>
      <Section title="Loading strategy">
        <RadioCards
          path="skills.mode"
          label="Mode"
          options={[
            { value: "progressive", title: "Progressive disclosure", desc: "Only names and descriptions sit in the prompt. The agent loads full instructions with a tool call when it needs them. Scales to many skills." },
            { value: "eager", title: "Eager", desc: "All instructions go into the system prompt up front. Simple, but every skill costs tokens on every request." },
          ]}
        />
      </Section>
      <Section title="Skills" desc="A skill is a named playbook: when to use it (description) and how (instructions).">
        <ListEditor<Skill>
          path="skills.items"
          noun="skill"
          addLabel="Add skill"
          empty="No skills yet."
          itemLabel={(s) => s.name || "New skill"}
          newItem={() => ({ name: "", description: "", instructions: "" }) as Skill}
          renderItem={(_s, _i, p) => (
            <>
              <Field path={`${p}.name`} label="Name" mono placeholder="refund_policy" validate={nameCheck} />
              <Field path={`${p}.description`} label="Description" help="When should the agent use this skill?" />
              <Field path={`${p}.instructions`} label="Instructions" type="textarea" rows={6} help="Markdown is fine. Steps, rules, examples." />
            </>
          )}
        />
      </Section>
    </>
  );
}

export function MemoryStep() {
  const { spec } = useEditor();
  const off = !spec.memory.persistent;
  return (
    <>
      <Section title="Static notes" desc="Like an AGENTS.md file: facts and conventions the agent should always know.">
        <Field
          path="memory.staticNotes"
          label="Notes"
          type="textarea"
          rows={8}
          mono
          placeholder={"- The production database is read-only.\n- Prefer metric units.\n- Our support hours are 9–17 CET."}
        />
      </Section>
      <Section title="Persistent memory" desc="A store the agent writes to and recalls from across conversations.">
        <Field path="memory.persistent" label="Enable persistent memory" type="toggle" />
        <Field path="memory.path" label="Store path" mono dim={off} dimNote="Only used when persistent memory is on." help="JSON file, relative to where the binary runs." />
        <Field
          path="memory.scope"
          label="Scope"
          type="select"
          dim={off}
          options={[
            ["per_user", "per_user — separate memories per session/user"],
            ["global", "global — one shared memory for everyone"],
          ]}
        />
        <Field path="memory.autoInject" label="Auto-inject recent memories" type="number" min={0} dim={off} help="Put the N most recent memories into the prompt. 0 = none." />
        <Field path="memory.enableTools" label="Give the agent memory tools" type="toggle" dim={off} help="Lets the model save and search memories itself." />
      </Section>
    </>
  );
}

export function SessionsStep() {
  const { spec } = useEditor();
  const s = spec.sessions;
  const off = s.mode !== "server";
  return (
    <>
      <Section title="Conversation state">
        <RadioCards
          path="sessions.mode"
          label="Mode"
          options={[
            { value: "stateless", title: "Stateless", desc: "Exactly like the OpenAI API: the client sends the full message history every time. Nothing is stored." },
            { value: "server", title: "Server-side sessions", desc: "The binary keeps an append-only JSONL log per session id. Clients send a session header and only the newest message." },
          ]}
        />
        <Field path="sessions.headerName" label="Session header" mono dim={off} dimNote="Only used in server mode." help="Clients send their session id in this header." />
        <Field path="sessions.dir" label="Session directory" mono dim={off} />
        <Field path="sessions.maxMessages" label="Max messages kept per session" type="number" min={0} dim={off} />
      </Section>
      {!off ? (
        <Callout kind="info">
          Clients send <code>{`${s.headerName || "X-Session-Id"}: <any id>`}</code> and a messages array with just the new user turn.
          Without the header a request behaves statelessly.
        </Callout>
      ) : null}
    </>
  );
}

export function ContextStep() {
  const { spec } = useEditor();
  const c = spec.context;
  return (
    <>
      <Section title="Window">
        <Field path="context.maxContextTokens" label="Max context tokens" type="number" min={0} help="Your budget, usually a bit below the model's real limit." />
        <Half>
          <Stack gap={3}>
            <span className="cds--label">Compaction triggers at</span>
            <code className="cds--type-code-02">
              {c.strategy === "none" ? "never (strategy: none)" : `~${Math.round((c.maxContextTokens || 0) * (c.triggerRatio || 0)).toLocaleString()} tokens`}
            </code>
          </Stack>
        </Half>
      </Section>
      <Section title="Compaction strategy">
        <RadioCards
          path="context.strategy"
          label="When the window fills up"
          options={[
            { value: "none", title: "None", desc: "Send everything. Requests fail once the model's limit is exceeded." },
            { value: "sliding_window", title: "Sliding window", desc: "Drop the oldest turns, keep the system prompt and the most recent messages. Cheap and predictable." },
            { value: "summarize", title: "Summarize", desc: "Replace older turns with a model-written summary. Keeps long-range facts at the cost of an extra call." },
          ]}
        />
        <Field path="context.triggerRatio" label="Trigger ratio" type="slider" min={0.1} max={1} step={0.05} dim={c.strategy === "none"} help="Compact when usage passes this fraction of max context tokens." />
        <Field path="context.keepRecentMessages" label="Keep recent messages" type="number" min={0} dim={c.strategy === "none"} help="Always kept verbatim." />
        <Field path="context.summaryPrompt" label="Summary prompt" type="textarea" rows={4} dim={c.strategy !== "summarize"} dimNote="Only used by the summarize strategy." />
      </Section>
      <Section title="Tool-result pruning" desc="Old tool output is the fastest way to fill a context window.">
        <Field path="context.pruneToolResults" label="Prune old tool results" type="toggle" />
        <Field path="context.pruneKeepLast" label="Keep last N results intact" type="number" min={0} dim={!c.pruneToolResults} />
        <Field path="context.pruneMaxChars" label="Shrink older results to" type="number" suffix="chars" min={0} dim={!c.pruneToolResults} />
      </Section>
    </>
  );
}

export function ObservabilityStep() {
  return (
    <>
      <Section title="Logging">
        <Field path="observability.logLevel" label="Log level" type="select" options={["debug", "info", "warn", "error"]} />
        <Field path="observability.logFormat" label="Log format" type="select" options={[["text", "text — human readable"], ["json", "json — for log pipelines"]]} />
      </Section>
      <Section title="Tracing">
        <Field path="observability.traceFile" label="Trace file" mono wide placeholder="./harness-data/trace.jsonl" help="JSONL file with every step, tool call and model request. Empty = no trace file." />
        <Field path="observability.traceHeader" label="Return X-Harness-Trace-Id header" type="toggle" help="Lets clients correlate a response with its trace events." />
        <Field path="observability.includeUsage" label="Include token usage in responses" type="toggle" help="Aggregated over every model call in the loop, including sub-agents." />
      </Section>
    </>
  );
}
