"use client";
// Sub-agents, Permissions & sandbox, Guardrails.
import { useState } from "react";
import {
  Button,
  Select,
  SelectItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
  TextInput,
} from "@carbon/react";
import type { GuardRule, SubagentSpec } from "@/lib/spec.generated";
import { Callout, CheckGroup, Field, Half, ListEditor, RadioCards, Section, Wide, nameCheck, useEditor } from "../fields";

export function SubagentsStep() {
  const { spec, catalog } = useEditor();
  const toolOpts = [...catalog.builtinTools.map((t) => t.name), ...spec.tools.httpTools.map((t) => t.name).filter(Boolean)];
  return (
    <>
      <Callout kind="info">
        Each sub-agent appears to the main agent as a tool named <code>agent_&lt;name&gt;</code>. The main agent sends it a task; the
        sub-agent runs its own loop in a fresh context and returns only its final answer.
      </Callout>
      <Section title="Sub-agents">
        <ListEditor<SubagentSpec>
          path="subagents"
          noun="sub-agent"
          addLabel="Add sub-agent"
          empty="No sub-agents. The main agent does everything itself."
          itemLabel={(s) => (s.name ? `agent_${s.name}` : "New sub-agent")}
          newItem={() => ({ name: "", description: "", systemPrompt: "", tools: [], maxSteps: 6 }) as SubagentSpec}
          renderItem={(_s, _i, p) => (
            <>
              <Field path={`${p}.name`} label="Name" mono placeholder="researcher" validate={nameCheck} />
              <Field path={`${p}.maxSteps`} label="Max steps" type="number" min={1} />
              <Field path={`${p}.description`} label="Description" wide help="Becomes the tool description. Tell the main agent when to delegate." />
              <Field path={`${p}.systemPrompt`} label="System prompt" type="textarea" rows={4} validate={(v: string) => (v ? "" : "Required")} />
              <Field
                path={`${p}.model`}
                label="Model override"
                mono
                omitEmpty
                optionalTag
                placeholder={spec.model.model}
                help="Another model name on the same provider. Empty = same as the main agent."
              />
              <CheckGroup path={`${p}.tools`} label="Tools" options={toolOpts} help="Any built-in or HTTP tool, whether or not the main agent has it." />
            </>
          )}
        />
      </Section>
    </>
  );
}

export function PermissionsStep() {
  const { spec, update, readOnly, catalog } = useEditor();
  const [custom, setCustom] = useState("");
  const pm = spec.permissions;
  const pol = pm.toolPolicies ?? {};
  const enabled = new Set(spec.tools.builtins);
  const rows = [
    ...catalog.builtinTools.map((t) => ({ name: t.name, kind: "built-in", active: enabled.has(t.name), custom: false })),
    ...spec.tools.httpTools.filter((t) => t.name).map((t) => ({ name: t.name, kind: "http", active: true, custom: false })),
    ...spec.subagents.filter((s) => s.name).map((s) => ({ name: `agent_${s.name}`, kind: "sub-agent", active: true, custom: false })),
  ];
  const known = new Set(rows.map((r) => r.name));
  for (const k of Object.keys(pol)) if (!known.has(k)) rows.push({ name: k, kind: "custom", active: true, custom: true });

  const setPolicy = (name: string, value: string) =>
    update((d) => {
      d.permissions.toolPolicies ??= {};
      if (value) d.permissions.toolPolicies[name] = value;
      else delete d.permissions.toolPolicies[name];
    });
  const addCustom = () => {
    const n = custom.trim();
    if (!n) return;
    if (!pol[n]) setPolicy(n, "deny");
    setCustom("");
  };

  return (
    <>
      <Section title="Default">
        <RadioCards
          path="permissions.defaultPolicy"
          label="Tools without a rule"
          options={[
            { value: "allow", title: "Allow", desc: "Every tool may run unless denied below. Convenient; rely on per-tool deny rules." },
            { value: "deny", title: "Deny", desc: "Nothing runs unless explicitly allowed below. Safest for exposed deployments." },
          ]}
        />
      </Section>
      <Section title="Per-tool policy" desc="webhook = ask your approval endpoint before each call. MCP tools can be matched as mcp:<server> or by their tool name.">
        <Wide>
          <TableContainer>
            <Table size="sm">
              <TableHead>
                <TableRow>
                  <TableHeader scope="col">Tool</TableHeader>
                  <TableHeader scope="col">Kind</TableHeader>
                  <TableHeader scope="col">Policy</TableHeader>
                  <TableHeader scope="col">
                    <span className="cds--visually-hidden">Actions</span>
                  </TableHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.name}>
                    <TableCell>
                      <code>{r.name}</code>
                      {!r.active ? (
                        <>
                          {" "}
                          <Tag as="span" size="sm" type="gray">
                            not enabled
                          </Tag>
                        </>
                      ) : null}
                    </TableCell>
                    <TableCell>{r.kind}</TableCell>
                    <TableCell>
                      <Select
                        id={`policy-${r.name}`}
                        size="sm"
                        hideLabel
                        labelText={`Policy for ${r.name}`}
                        disabled={readOnly}
                        value={pol[r.name] ?? ""}
                        onChange={(e) => setPolicy(r.name, e.target.value)}
                      >
                        <SelectItem value="" text={`default (${pm.defaultPolicy})`} />
                        <SelectItem value="allow" text="allow" />
                        <SelectItem value="deny" text="deny" />
                        <SelectItem value="webhook" text="webhook" />
                      </Select>
                    </TableCell>
                    <TableCell>
                      {r.custom && !readOnly ? (
                        <Button kind="danger--tertiary" size="sm" onClick={() => setPolicy(r.name, "")}>
                          Remove
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Wide>
        {readOnly ? null : (
          <>
            <Half>
              <TextInput
                id="custom-policy-tool"
                size="sm"
                hideLabel
                labelText="Tool name for a custom policy"
                autoComplete="off"
                spellCheck={false}
                placeholder="mcp:github or a tool name"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustom();
                  }
                }}
              />
            </Half>
            <Half>
              <Button kind="tertiary" size="sm" onClick={addCustom}>
                Add rule
              </Button>
            </Half>
          </>
        )}
      </Section>
      <Section title="Approval & sandbox">
        <Field
          path="permissions.approvalWebhook"
          label="Approval webhook"
          type="url"
          mono
          wide
          placeholder="https://example.com/approve"
          help='Receives POST {tool, arguments, session}. Respond {"allow": true} or {"allow": false, "reason": "..."}.'
          validate={(v: string) => (!v && Object.values(pol).includes("webhook") ? "Required because a tool uses the webhook policy" : "")}
        />
        <Field path="permissions.workspaceRoot" label="Workspace root" mono help="File and shell tools cannot escape this directory. Relative to where the binary runs." />
      </Section>
    </>
  );
}

function RuleEditor({ path, help }: { path: string; help: string }) {
  return (
    <ListEditor<GuardRule>
      path={path}
      help={help}
      noun="rule"
      addLabel="Add rule"
      empty="No rules."
      itemLabel={(r) => `${r.name || "Unnamed rule"}  ·  ${r.action || ""}`}
      newItem={() => ({ name: "", type: "keyword", pattern: "", action: "block" }) as GuardRule}
      renderItem={(r, _i, p) => (
        <>
          <Field path={`${p}.name`} label="Name" placeholder="no-secrets" />
          <Field path={`${p}.type`} label="Match type" type="select" options={[["keyword", "keyword — case-insensitive substring"], ["regex", "regex — RE2 syntax"]]} />
          <Field
            path={`${p}.pattern`}
            label="Pattern"
            mono
            placeholder={r.type === "regex" ? "(?i)sk-[a-z0-9]{20,}" : "internal only"}
            validate={(v: string) => {
              if (!v) return "Required";
              if (r.type !== "regex") return "";
              try {
                new RegExp(v.replace(/^\(\?[a-z]+\)/, ""));
                return "";
              } catch (e) {
                return `Invalid regex: ${(e as Error).message}`;
              }
            }}
          />
          <Field
            path={`${p}.action`}
            label="Action"
            type="select"
            options={[
              ["block", "block — reject with the blocked message"],
              ["redact", "redact — replace the match with [REDACTED]"],
              ["warn", "warn — log and continue"],
            ]}
          />
        </>
      )}
    />
  );
}

export function GuardrailsStep() {
  return (
    <>
      <Section title="Input rules">
        <RuleEditor path="guardrails.inputRules" help="Checked against the user's messages before the model sees them." />
      </Section>
      <Section title="Output rules">
        <RuleEditor path="guardrails.outputRules" help="Checked against the final answer before the client sees it." />
      </Section>
      <Section title="General">
        <Field path="guardrails.redactPII" label="Redact PII" type="toggle" help="Masks emails, phone numbers, card numbers and similar in input and output." />
        <Field path="guardrails.maxInputChars" label="Max input size" type="number" suffix="chars" min={0} help="0 = no limit." />
        <Field path="guardrails.blockedMessage" label="Blocked message" wide help="Returned as the assistant reply when a block rule matches." />
      </Section>
    </>
  );
}
