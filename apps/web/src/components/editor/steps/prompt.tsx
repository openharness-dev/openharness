"use client";
import type { PromptSection, Spec } from "@/lib/spec.generated";
import { CodeBlock, Field, ListEditor, RadioCards, Section, Wide, useEditor, type Catalog } from "../fields";

/** An approximation of the system prompt the runtime assembles. */
export function assemblePrompt(s: Spec, catalog: Catalog): string {
  const parts: string[] = [];
  if (s.prompt.system) parts.push(s.prompt.system.trim());
  for (const sec of s.prompt.sections ?? []) {
    if (sec.enabled && (sec.title || sec.content)) parts.push(`## ${sec.title || "Untitled"}\n${(sec.content || "").trim()}`);
  }
  if (s.prompt.includeDateTime) parts.push("Current date and time: [filled in per request]");
  if (s.prompt.includeToolSummary) {
    const tools = [
      ...catalog.builtinTools.filter((t) => s.tools.builtins.includes(t.name)).map((t) => `- ${t.name}: ${t.description}`),
      ...s.tools.httpTools.filter((t) => t.name).map((t) => `- ${t.name}: ${t.description || ""}`),
      ...s.subagents.filter((a) => a.name).map((a) => `- agent_${a.name}: ${a.description || ""}`),
    ];
    if (tools.length) parts.push(`## Available tools\n${tools.join("\n")}`);
  }
  const skills = s.skills.items.filter((k) => k.name);
  if (skills.length) {
    parts.push(
      s.skills.mode === "eager"
        ? `## Skills\n${skills.map((k) => `### ${k.name}\n${k.description || ""}\n\n${(k.instructions || "").trim()}`).join("\n\n")}`
        : `## Skills\nLoad a skill's full instructions with the load_skill tool before using it.\n${skills.map((k) => `- ${k.name}: ${k.description || ""}`).join("\n")}`,
    );
  }
  const mem: string[] = [];
  if (s.memory.staticNotes?.trim()) mem.push(s.memory.staticNotes.trim());
  if (s.memory.persistent && s.memory.autoInject > 0) mem.push(`[up to ${s.memory.autoInject} most recent saved memories]`);
  if (mem.length) parts.push(`## Memory\n${mem.join("\n\n")}`);
  const policy = s.prompt.clientSystemPolicy;
  if (policy === "append") parts.push("[+ client system message, if any]");
  if (policy === "replace") return "[client system message, if any, replaces everything below]\n\n" + parts.join("\n\n");
  return parts.join("\n\n");
}

export function PromptStep() {
  const { spec, catalog } = useEditor();
  const text = assemblePrompt(spec, catalog);
  return (
    <>
      <Section title="Base instructions">
        <Field path="prompt.system" label="System prompt" type="textarea" rows={9} help="The core persona and rules. Sent first on every request." />
      </Section>
      <Section title="Sections" desc="Optional named blocks appended after the base prompt, in order. Toggle them off to keep them around without sending them.">
        <ListEditor<PromptSection>
          path="prompt.sections"
          noun="section"
          reorder
          addLabel="Add section"
          empty="No extra sections."
          itemLabel={(s) => (s.title || "Untitled section") + (s.enabled ? "" : "  (off)")}
          newItem={() => ({ title: "", content: "", enabled: true })}
          renderItem={(_s, _i, p) => (
            <>
              <Field path={`${p}.title`} label="Title" placeholder="Style guide" />
              <Field path={`${p}.enabled`} label="Enabled" type="toggle" />
              <Field path={`${p}.content`} label="Content" type="textarea" rows={4} />
            </>
          )}
        />
      </Section>
      <Section title="Assembly">
        <Field
          path="prompt.includeDateTime"
          label="Include current date & time"
          type="toggle"
          help={'Models do not know today\'s date. This line fixes "what day is it" mistakes.'}
        />
        <Field
          path="prompt.includeToolSummary"
          label="Include tool summary"
          type="toggle"
          help="A short list of enabled tools in prose. Usually unnecessary: tools are also sent as schemas."
        />
        <RadioCards
          path="prompt.clientSystemPolicy"
          label="When the client sends its own system message"
          options={[
            { value: "append", title: "Append", desc: "Your prompt first, then the client's system message." },
            { value: "replace", title: "Replace", desc: "The client's system message replaces yours entirely." },
            { value: "ignore", title: "Ignore", desc: "Drop client system messages. Your prompt always wins." },
          ]}
        />
      </Section>
      <Section
        title="Assembled prompt preview"
        right={
          <p className="text-xs text-muted-foreground tabular-nums">
            {text.length.toLocaleString()} chars · ~{Math.ceil(text.length / 4).toLocaleString()} tokens
          </p>
        }
        desc="Approximation of what the model receives. The runtime fills in real dates, memories and the client's message."
      >
        <Wide>
          <CodeBlock text={text} wrap label="Assembled prompt preview" />
        </Wide>
      </Section>
    </>
  );
}
