"use client";
import type { HookSpec } from "@/lib/spec.generated";
import { StructuredListBody, StructuredListCell, StructuredListRow, StructuredListWrapper } from "@carbon/react";
import { CodeBlock, Field, ListEditor, Section, Wide, useEditor } from "../fields";

export const HOOK_EVENT_INFO: Record<string, string> = {
  turn_start: "Once per request, after input guardrails, before the first model call.",
  pre_step: "Before every model call inside the loop. Good for injecting fresh context.",
  pre_tool: "Before each tool executes. A blocking webhook can veto the call.",
  post_tool: "After each tool returns. Inspect or annotate results.",
  turn_end: "After the final answer is ready, before it is returned to the client.",
  on_error: "Whenever a model or tool error occurs.",
};

const REQUEST = 'POST <your url>\nContent-Type: application/json\n\n{\n  "event": "pre_tool",\n  "data": { "tool": "shell", "arguments": { ... }, "session": "..." }\n}';
const RESPONSE =
  '// veto the step or tool call\n{ "action": "block", "message": "Not allowed" }\n\n// add text to the model\'s context\n{ "inject": "Remember: prices are in EUR." }\n\n// or anything else / empty body: continue';

export function HooksStep() {
  const { catalog } = useEditor();
  const events = catalog.hookEvents;
  return (
    <>
      <Section
        title="Webhook contract"
        desc="Webhook hooks receive a POST with JSON. Blocking hooks wait for the reply and can veto or inject; non-blocking hooks are fire-and-forget."
      >
        <Wide>
          <CodeBlock text={REQUEST} lang="request" />
        </Wide>
        <Wide>
          <CodeBlock text={RESPONSE} lang="response" />
        </Wide>
        <Wide>
          <StructuredListWrapper isCondensed aria-label="Hook events">
            <StructuredListBody>
              {events.map((e) => (
                <StructuredListRow key={e}>
                  <StructuredListCell noWrap>
                    <code>{e}</code>
                  </StructuredListCell>
                  <StructuredListCell>{HOOK_EVENT_INFO[e] ?? ""}</StructuredListCell>
                </StructuredListRow>
              ))}
            </StructuredListBody>
          </StructuredListWrapper>
        </Wide>
      </Section>
      <Section title="Hooks">
        <ListEditor<HookSpec>
          path="hooks"
          noun="hook"
          addLabel="Add hook"
          empty="No hooks."
          itemLabel={(x) => `${x.event || "?"}  →  ${x.type || "?"}${x.type === "webhook" && x.url ? "  " + x.url : ""}`}
          newItem={() => ({ event: "pre_tool", type: "webhook", url: "", content: "", blocking: false, timeoutMs: 3000 }) as HookSpec}
          renderItem={(x, _i, p) => (
            <>
              <Field path={`${p}.event`} label="Event" type="select" options={events} help={HOOK_EVENT_INFO[x.event]} />
              <Field
                path={`${p}.type`}
                label="Type"
                type="select"
                options={[
                  ["webhook", "webhook — POST to a URL"],
                  ["log", "log — write a log line"],
                  ["inject", "inject — add fixed text to context"],
                ]}
              />
              {x.type === "webhook" ? (
                <Field
                  path={`${p}.url`}
                  label="URL"
                  type="url"
                  mono
                  wide
                  omitEmpty
                  placeholder="https://example.com/hooks/agent"
                  validate={(v: string) => (v ? "" : "Required for webhook hooks")}
                />
              ) : (
                <Field
                  path={`${p}.content`}
                  label={x.type === "inject" ? "Text to inject" : "Log message"}
                  type="textarea"
                  rows={3}
                  omitEmpty
                  help={x.type === "inject" ? "Added to the model's context when the event fires." : "Optional label written with the event data."}
                />
              )}
              <Field path={`${p}.blocking`} label="Blocking" type="toggle" help="Wait for the result. Required for a webhook to block or inject." />
              <Field path={`${p}.timeoutMs`} label="Timeout" type="number" suffix="ms" min={0} />
            </>
          )}
        />
      </Section>
    </>
  );
}
