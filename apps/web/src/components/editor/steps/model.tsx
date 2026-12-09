"use client";
import { TrashIcon } from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import type { ModelRef } from "@/lib/spec.generated";
import { Callout, Field, ListEditor, Section, Wide, useEditor } from "../fields";
import { getPath } from "../spec-path";

const PROVIDER_PRESETS = [
  { id: "deepseek", label: "DeepSeek", provider: "openai", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", apiKeyEnv: "DEEPSEEK_API_KEY" },
  { id: "openai", label: "OpenAI", provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1", apiKeyEnv: "OPENAI_API_KEY" },
  { id: "anthropic", label: "Anthropic", provider: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-5-5", apiKeyEnv: "ANTHROPIC_API_KEY" },
  { id: "ollama", label: "Ollama (local)", provider: "openai", baseUrl: "http://localhost:11434/v1", model: "llama3.1", apiKeyEnv: "" },
  { id: "openrouter", label: "OpenRouter", provider: "openai", baseUrl: "https://openrouter.ai/api/v1", model: "deepseek/deepseek-chat", apiKeyEnv: "OPENROUTER_API_KEY" },
];

function QuickFill({ path }: { path: string }) {
  const { update, readOnly } = useEditor();
  if (readOnly) return null;
  return (
    <Wide>
      <div role="group" aria-label="Quick-fill provider" className="flex flex-col gap-2">
        <span className="text-xs leading-none">Quick fill</span>
        <div className="flex flex-wrap gap-1">
          {PROVIDER_PRESETS.map((p) => (
            <Button
              key={p.id}
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                update((d) => {
                  Object.assign(getPath(d, path) as ModelRef, { provider: p.provider, baseUrl: p.baseUrl, model: p.model, apiKeyEnv: p.apiKeyEnv });
                })
              }
            >
              {p.label}
            </Button>
          ))}
        </div>
      </div>
    </Wide>
  );
}

/**
 * Provider, model, base URL and key env var. Saved harnesses never hold an
 * inline API key (the spec is shared with the org): keys come from the
 * binary's environment. An imported spec that has one is flagged.
 */
function ModelRefFields({ path }: { path: string }) {
  const { spec, update, readOnly } = useEditor();
  const inlineKey = getPath(spec, `${path}.apiKey`) as string | undefined;
  return (
    <>
      <Field
        path={`${path}.provider`}
        label="Provider"
        type="select"
        options={[
          ["openai", "OpenAI-compatible (chat/completions)"],
          ["anthropic", "Anthropic (Messages API)"],
        ]}
        help="DeepSeek, OpenAI, Ollama, OpenRouter, vLLM, Groq… all speak the OpenAI-compatible protocol."
      />
      <Field path={`${path}.model`} label="Model" mono placeholder="deepseek-chat" validate={(v: string) => (v ? "" : "Required")} />
      <Field
        path={`${path}.baseUrl`}
        label="Base URL"
        type="url"
        mono
        wide
        placeholder="https://api.deepseek.com/v1"
        validate={(v: string) => (v ? "" : "Required")}
      />
      <Field
        path={`${path}.apiKeyEnv`}
        label="API key env var"
        mono
        placeholder="DEEPSEEK_API_KEY"
        help="Read at runtime from the binary's environment. Leave empty for keyless local servers."
      />
      {inlineKey ? (
        <Wide>
          <Callout kind="danger">
            <p>
              <strong>This spec contains an inline API key.</strong> Saved harnesses are shared with your organization, so keys
              belong in the binary&apos;s environment instead.
            </p>
            {readOnly ? null : (
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => update((d) => void delete (getPath(d, path) as ModelRef).apiKey)}>
                  <TrashIcon data-icon="inline-start" />
                  Remove it
                </Button>
              </div>
            )}
          </Callout>
        </Wide>
      ) : null}
    </>
  );
}

export function ModelStep() {
  const { spec } = useEditor();
  return (
    <>
      <Section title="Primary model">
        <QuickFill path="model" />
        <ModelRefFields path="model" />
      </Section>
      <Section title="Sampling" desc="Leave temperature or top-p empty to use the provider default.">
        <Field path="model.temperature" label="Temperature" type="number" float optional optionalTag min={0} max={2} step={0.1} placeholder="provider default" />
        <Field path="model.topP" label="Top-p" type="number" float optional optionalTag min={0} max={1} step={0.05} placeholder="provider default" />
        <Field path="model.maxTokens" label="Max output tokens" type="number" min={0} help="0 lets the provider decide." />
        <Field
          path="model.reasoningEffort"
          label="Reasoning effort"
          type="select"
          omitEmpty
          options={[
            ["", "Not set"],
            ["low", "low"],
            ["medium", "medium"],
            ["high", "high"],
          ]}
          help="Sent to models that support it (o-series, reasoning models). Ignored otherwise."
        />
      </Section>
      <Section title="Reliability">
        <Field path="model.timeoutSec" label="Timeout per model call" type="number" suffix="sec" min={0} />
        <Field path="model.retries" label="Retries" type="number" min={0} max={10} help="On 429/5xx and network errors, with backoff, before trying a fallback." />
        <Field
          path="model.clientParamPolicy"
          label="Client sampling params"
          type="select"
          wide
          options={[
            ["respect", "respect — use temperature / max_tokens sent by the client"],
            ["ignore", "ignore — always use the values configured here"],
          ]}
        />
      </Section>
      <Section title="Advanced request shaping" desc="Merged into every upstream request. Useful for provider-specific switches.">
        <Field path="model.extraHeaders" label="Extra headers" type="json" expect="stringMap" placeholder={'{\n  "HTTP-Referer": "https://example.com"\n}'} help="JSON object of string values." />
        <Field path="model.extraBody" label="Extra body fields" type="json" expect="object" placeholder={'{\n  "thinking": { "type": "enabled" }\n}'} help="JSON object merged into the request body." />
      </Section>
      <Section title="Fallback chain" desc="Tried in order when the primary model fails after its retries.">
        <ListEditor<ModelRef>
          path="model.fallbacks"
          noun="fallback"
          reorder
          addLabel="Add fallback model"
          empty="No fallbacks. If the primary fails, the request fails."
          itemLabel={(f) => (f.model || "New fallback") + (f.baseUrl ? `  ·  ${f.baseUrl.replace(/^https?:\/\//, "")}` : "")}
          newItem={() => ({ provider: "openai", baseUrl: "", model: "", apiKeyEnv: "" })}
          renderItem={(_f, _i, p) => (
            <>
              <QuickFill path={p} />
              <ModelRefFields path={p} />
            </>
          )}
        />
      </Section>
      {spec.model.provider === "anthropic" ? (
        <Callout kind="info">Anthropic uses its own Messages API. The harness translates OpenAI-style requests, tools and streaming for you.</Callout>
      ) : null}
    </>
  );
}
