// Dotted paths into the spec ("model.baseUrl", "model.fallbacks.0.model").

type Key = string | number;

export function parsePath(p: string): Key[] {
  return p.split(".").map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

export function getPath(obj: unknown, p: string): unknown {
  let o: unknown = obj;
  for (const k of parsePath(p)) {
    if (o == null || typeof o !== "object") return undefined;
    o = (o as Record<Key, unknown>)[k];
  }
  return o;
}

/** Mutates obj (callers work on a clone). undefined removes the key. */
export function setPath(obj: object, p: string, v: unknown): void {
  const ks = parsePath(p);
  let o = obj as Record<Key, unknown>;
  for (let i = 0; i < ks.length - 1; i++) {
    const next = o[ks[i]];
    if (next == null || typeof next !== "object") o[ks[i]] = typeof ks[i + 1] === "number" ? [] : {};
    o = o[ks[i]] as Record<Key, unknown>;
  }
  const last = ks[ks.length - 1];
  if (v === undefined) delete o[last];
  else o[last] = v;
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// Map-typed fields are replaced wholesale rather than deep-merged.
const MAP_KEYS = new Set(["toolPolicies", "extraBody", "extraHeaders", "headers", "env"]);

function deepMerge(base: unknown, over: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(over)) return over === undefined ? base : structuredClone(over);
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (MAP_KEYS.has(k)) out[k] = structuredClone(v);
    else if (isPlainObject(v) && isPlainObject(base[k])) out[k] = deepMerge(base[k], v);
    else out[k] = structuredClone(v);
  }
  return out;
}

const ARRAYS = [
  "server.corsOrigins", "model.fallbacks", "prompt.sections", "tools.builtins", "tools.httpTools", "tools.mcpServers",
  "tools.shell.allowedCommands", "tools.fetch.allowedDomains", "skills.items", "subagents",
  "guardrails.inputRules", "guardrails.outputRules", "hooks",
];

/** The draft layered over the defaults, with every list present (like spec.Parse). */
export function normalizeSpec<T extends object>(defaults: T, raw: unknown): T {
  const s = deepMerge(structuredClone(defaults), isPlainObject(raw) ? raw : {}) as Record<string, unknown>;
  for (const p of ARRAYS) if (!Array.isArray(getPath(s, p))) setPath(s, p, []);
  if (!isPlainObject(getPath(s, "permissions.toolPolicies"))) setPath(s, "permissions.toolPolicies", {});
  for (const sa of (s.subagents as Record<string, unknown>[]) ?? []) if (!Array.isArray(sa.tools)) sa.tools = [];
  if (!s.version) s.version = "1";
  return s as T;
}
