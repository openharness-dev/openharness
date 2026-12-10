"use client";
import { CodeBlock } from "@/components/code-block";
import { Field, Half, Help, RadioCards, Section, useEditor } from "../fields";

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function IdentityStep() {
  const { spec } = useEditor();
  const sv = spec.server;
  const host = sv.host === "0.0.0.0" ? "127.0.0.1" : sv.host || "127.0.0.1";
  return (
    <>
      <Section title="Agent">
        <Field
          path="name"
          label="Name"
          mono
          help="Letters, digits, - and _. Used for the binary filename, logs and traces."
          validate={(v: string) => (NAME_RE.test(v) ? "" : "Use 1–64 letters, digits, - or _")}
          after={(d, old: string) => {
            // The advertised model id follows the name until it's changed.
            if (d.server.modelId === old) d.server.modelId = d.name;
          }}
        />
        <Field
          path="server.modelId"
          label="Advertised model id"
          mono
          help='What clients pass as "model" and what GET /v1/models lists. Follows the name until you change it.'
        />
        <Field path="description" label="Description" wide help="Shown in --help and on GET /v1/models." />
      </Section>
      <Section title="Endpoint" desc="The binary serves an OpenAI-compatible API. Clients point their SDK at the base URL below.">
        <Field path="server.host" label="Host" mono help="127.0.0.1 = this machine only. 0.0.0.0 = reachable on the network." />
        <Field path="server.port" label="Port" type="number" min={1} max={65535} />
        <Field
          path="server.requestTimeoutSec"
          label="Request timeout"
          type="number"
          suffix="sec"
          min={0}
          help="Hard limit for one chat completion request, tool calls included."
        />
        <Half>
          <div role="group" aria-labelledby="base-url-label" className="flex flex-col gap-2">
            <span id="base-url-label" className="text-xs leading-none">
              Base URL
            </span>
            <CodeBlock>{`http://${host}:${sv.port || 8080}/v1`}</CodeBlock>
            <Help>Routes: POST /chat/completions, GET /models, GET /health.</Help>
          </div>
        </Half>
      </Section>
      <Section title="Authentication">
        <RadioCards
          path="server.authMode"
          label="Auth mode"
          options={[
            { value: "none", title: "None", desc: "Anyone who can reach the port can use the agent. Fine on localhost." },
            { value: "bearer", title: "Bearer token", desc: "Clients send Authorization: Bearer <key>. Accepted keys come from an env var." },
          ]}
        />
        <Field
          path="server.apiKeyEnv"
          label="Accepted keys env var"
          mono
          dim={sv.authMode !== "bearer"}
          dimNote="Only used when auth mode is Bearer token."
          help='Comma-separated list of valid keys, e.g. HARNESS_API_KEYS="key1,key2".'
          validate={(v: string) => (sv.authMode === "bearer" && !v ? "Required for bearer auth" : "")}
        />
      </Section>
      <Section title="Clients">
        <Field
          path="server.corsOrigins"
          label="CORS origins"
          type="csv"
          mono
          placeholder="https://app.example.com, http://localhost:3000"
          help="Comma-separated. Empty disables CORS; * allows any origin (browser apps)."
        />
        <Field
          path="server.streamToolEvents"
          label="Stream tool activity"
          type="toggle"
          help="Surface tool calls and results as reasoning_content deltas so chat UIs can show what the agent is doing."
        />
      </Section>
    </>
  );
}
