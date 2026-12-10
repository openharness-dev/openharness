"use client";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { BuiltinTool, HTTPTool, MCPServer } from "@/lib/spec.generated";
import { Field, Help, ListEditor, Section, StepLink, Wide, nameCheck, useEditor } from "../fields";

const PARAMS_TEMPLATE = { type: "object", properties: { query: { type: "string", description: "What to look up" } }, required: ["query"] };

function ToolRow({ bt }: { bt: BuiltinTool }) {
  const { spec, update, readOnly, catalog } = useEditor();
  const on = spec.tools.builtins.includes(bt.name);
  const policy = spec.permissions.toolPolicies?.[bt.name] || spec.permissions.defaultPolicy;
  const id = `tool-${bt.name}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={on}
          disabled={readOnly}
          aria-describedby={`${id}-help`}
          onCheckedChange={(c) =>
            update((d) => {
              const checked = c === true;
              const all = catalog.builtinTools.map((t) => t.name);
              const list = d.tools.builtins.filter((x) => x !== bt.name);
              if (checked) list.push(bt.name);
              // Keep catalog order; unknown names (from imports) go last.
              d.tools.builtins = all.filter((n) => list.includes(n)).concat(list.filter((n) => !all.includes(n)));
            })
          }
        />
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id} className="flex-wrap">
            <code className="font-mono text-sm">{bt.name}</code>
            <Badge variant={bt.risk === "high" ? "outline" : "secondary"}>{bt.risk} risk</Badge>
          </Label>
          <Help id={`${id}-help`}>{bt.description}</Help>
        </div>
      </div>
      {on && policy !== "allow" ? (
        <div className="pl-6">
          <Help>
            {policy} by <StepLink step="permissions">permissions</StepLink>
          </Help>
        </div>
      ) : null}
      {on && bt.name === "shell" ? (
        <div className="grid gap-4 border-l pl-6 md:grid-cols-2">
          <Field path="tools.shell.allowedCommands" label="Allowed commands" type="csv" mono help="First word of the command must be in this list. Empty = any command (only if permissions allow shell)." />
          <Field path="tools.shell.timeoutSec" label="Shell timeout" type="number" suffix="sec" min={0} />
        </div>
      ) : null}
      {on && bt.name === "http_fetch" ? (
        <div className="grid gap-4 border-l pl-6 md:grid-cols-2">
          <Field path="tools.fetch.allowedDomains" label="Allowed domains" type="csv" mono placeholder="en.wikipedia.org, docs.python.org" help="Empty = any domain. Subdomains of listed domains are allowed." />
          <Field path="tools.fetch.maxBytes" label="Max response size" type="number" suffix="bytes" min={0} />
        </div>
      ) : null}
      {on && bt.name === "write_file" ? (
        <div className="grid gap-4 border-l pl-6 md:grid-cols-2">
          <Field path="tools.files.readOnly" label="Workspace is read-only" type="toggle" help="When on, write_file refuses every write even though it is enabled." />
        </div>
      ) : null}
    </div>
  );
}

export function ToolsStep() {
  const { spec, catalog } = useEditor();
  const t = spec.tools;
  const has = (n: string) => t.builtins.includes(n);
  return (
    <>
      <Section title="Built-in tools" desc="Shipped inside the runtime. Risky tools are confined to the workspace root set in Permissions.">
        <Wide>
          <div className="flex flex-col gap-5">
            {catalog.builtinTools.map((bt) => (
              <ToolRow key={bt.name} bt={bt} />
            ))}
          </div>
        </Wide>
        {!has("write_file") && (has("read_file") || has("list_dir")) ? (
          <Field path="tools.files.readOnly" label="Workspace is read-only" type="toggle" help="Applies to file tools. Only matters once write_file is enabled." />
        ) : null}
      </Section>
      <Section title="Execution pipeline" desc="Every tool result goes through this pipeline before the model sees it.">
        <Field path="tools.parallel" label="Run tool calls in parallel" type="toggle" help="When the model requests several tools in one step." />
        <Field path="tools.maxParallel" label="Max parallel calls" type="number" min={1} dim={!t.parallel} dimNote="Only used when parallel is on." />
        <Field path="tools.timeoutSec" label="Timeout per tool call" type="number" suffix="sec" min={0} />
        <Field path="tools.resultMaxChars" label="Max result size" type="number" suffix="chars" min={0} help="Longer results are truncated." />
        <Field path="tools.resultTruncation" label="Truncation" type="select" options={[["head_tail", "head_tail — keep start and end"], ["head", "head — keep the start"]]} />
        <Field
          path="tools.clientToolsPolicy"
          label="Tools sent by the client"
          type="select"
          wide
          options={[
            ["passthrough", "passthrough — offer them to the model; return their calls to the client (standard OpenAI behavior)"],
            ["ignore", "ignore — only the tools configured here exist"],
          ]}
        />
      </Section>
      <Section title="HTTP tools" desc="Turn any HTTP endpoint into a tool. The model fills in the arguments described by the JSON Schema.">
        <ListEditor<HTTPTool>
          path="tools.httpTools"
          noun="HTTP tool"
          addLabel="Add HTTP tool"
          empty="No HTTP tools."
          itemLabel={(x) => (x.name ? `${x.name}  ·  ${x.method || "GET"} ${x.url || ""}` : "New HTTP tool")}
          newItem={() => ({ name: "", description: "", method: "GET", url: "", headers: {}, parameters: structuredClone(PARAMS_TEMPLATE) }) as HTTPTool}
          renderItem={(_x, _i, p) => (
            <>
              <Field path={`${p}.name`} label="Name" mono placeholder="search_docs" validate={nameCheck} />
              <Field path={`${p}.method`} label="Method" type="select" options={["GET", "POST"]} />
              <Field path={`${p}.description`} label="Description" wide help="The model reads this to decide when to call the tool. Be specific." />
              <Field
                path={`${p}.url`}
                label="URL"
                mono
                wide
                placeholder="https://api.example.com/search?q={{query}}"
                help="Use {{arg}} placeholders for arguments. Remaining arguments go in the query string (GET) or JSON body (POST)."
                validate={(v: string) => (v ? "" : "Required")}
              />
              <Field
                path={`${p}.headers`}
                label="Headers"
                type="json"
                expect="stringMap"
                emptyValue={{}}
                rows={3}
                placeholder={'{\n  "Authorization": "Bearer ${MY_TOKEN}"\n}'}
                help="JSON object of strings. Put secrets in environment variables and reference them as ${NAME}: this spec is shared with your organization."
              />
              <Field path={`${p}.parameters`} label="Parameters (JSON Schema)" type="json" expect="object" rows={8} help="Describes the arguments. Must be an object schema." />
            </>
          )}
        />
      </Section>
      <Section title="MCP servers" desc="Model Context Protocol servers. Their tools join the registry, named by the server.">
        <ListEditor<MCPServer>
          path="tools.mcpServers"
          noun="MCP server"
          addLabel="Add MCP server"
          empty="No MCP servers."
          itemLabel={(x) => (x.name ? `${x.name}  ·  ${x.transport}` : "New MCP server")}
          newItem={() => ({ name: "", transport: "stdio", command: "", args: [], env: {}, url: "", headers: {} }) as MCPServer}
          renderItem={(x, _i, p) => (
            <>
              <Field path={`${p}.name`} label="Name" mono placeholder="github" validate={nameCheck} />
              <Field path={`${p}.transport`} label="Transport" type="select" options={[["stdio", "stdio — launch a local process"], ["http", "http — connect to a URL"]]} />
              {x.transport === "stdio" ? (
                <>
                  <Field path={`${p}.command`} label="Command" mono placeholder="npx" validate={(v: string) => (v ? "" : "Required for stdio")} />
                  <Field path={`${p}.args`} label="Arguments" type="args" help="Space-separated, or one per line if an argument contains spaces." placeholder="-y @modelcontextprotocol/server-github" />
                  <Field
                    path={`${p}.env`}
                    label="Environment"
                    type="json"
                    expect="stringMap"
                    emptyValue={{}}
                    rows={3}
                    placeholder={'{\n  "GITHUB_TOKEN": "${GITHUB_TOKEN}"\n}'}
                    help="Extra env vars for the process; the binary's own environment is inherited. Reference secrets as ${NAME}."
                  />
                  <Wide>
                    <Help>The command must exist on the machine where the binary runs.</Help>
                  </Wide>
                </>
              ) : (
                <>
                  <Field path={`${p}.url`} label="URL" type="url" mono wide placeholder="https://mcp.example.com/mcp" validate={(v: string) => (v ? "" : "Required for http")} />
                  <Field path={`${p}.headers`} label="Headers" type="json" expect="stringMap" emptyValue={{}} rows={3} />
                </>
              )}
            </>
          )}
        />
      </Section>
    </>
  );
}
