// Validation messages start with the spec field they are about
// ("model.baseUrl: required"); this maps them to the step that edits it.
const ERROR_PREFIX_TO_STEP: Record<string, string> = {
  version: "identity", name: "identity", description: "identity", server: "identity",
  model: "model", prompt: "prompt", tools: "tools", skills: "skills", memory: "memory",
  sessions: "sessions", context: "context", loop: "loop", subagents: "subagents",
  permissions: "permissions", guardrails: "guardrails", hooks: "hooks", observability: "observability",
};

export const stepOfError = (msg: string) => ERROR_PREFIX_TO_STEP[/^([a-zA-Z]+)/.exec(msg)?.[1] ?? ""] ?? "identity";
