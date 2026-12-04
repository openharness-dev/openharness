"use client";
// The editor's form kit: every control is bound to a dotted path in the spec
// (like the original builder's field() helper) and edits go through the
// editor context, which clones the spec, applies the change, then autosaves
// and revalidates.
import { createContext, useContext, useId, useState, type ReactNode } from "react";
import type { BuiltinTool, Component, Spec } from "@/lib/spec.generated";
import { getPath, isPlainObject, setPath } from "./spec-path";

export type Catalog = {
  components: Component[];
  builtinTools: BuiltinTool[];
  hookEvents: string[];
  defaults: Spec;
};

export type EditorCtx = {
  spec: Spec;
  catalog: Catalog;
  /** Apply a change to a clone of the spec. */
  update: (fn: (draft: Spec) => void) => void;
  readOnly: boolean;
  goTo: (step: string) => void;
  /** Problems from the Go validator; null while unknown. */
  errors: string[] | null;
  harnessId: string;
  /** True when the draft on the server matches the editor (nothing pending). */
  saved: boolean;
};

export const Editor = createContext<EditorCtx | null>(null);

export function useEditor(): EditorCtx {
  const ctx = useContext(Editor);
  if (!ctx) throw new Error("useEditor outside the editor");
  return ctx;
}

/** The value at a path, and a setter for it. */
export function useBound<T>(path: string): [T, (v: T | undefined, after?: (draft: Spec, old: T) => void) => void] {
  const { spec, update } = useEditor();
  const value = getPath(spec, path) as T;
  return [
    value,
    (v, after) =>
      update((draft) => {
        const old = structuredClone(getPath(draft, path)) as T;
        setPath(draft, path, v);
        after?.(draft, old);
      }),
  ];
}

type Option = { value: string; label: string };
const opts = (o: (string | [string, string] | Option)[]): Option[] =>
  o.map((x) => (Array.isArray(x) ? { value: x[0], label: x[1] } : typeof x === "string" ? { value: x, label: x } : x));

type FieldProps = {
  path: string;
  label: string;
  type?: "text" | "url" | "number" | "textarea" | "select" | "toggle" | "csv" | "lines" | "args" | "json" | "slider";
  help?: ReactNode;
  placeholder?: string;
  wide?: boolean;
  mono?: boolean;
  rows?: number;
  min?: number;
  max?: number;
  step?: number;
  float?: boolean;
  /** number: empty becomes null instead of 0 */
  optional?: boolean;
  /** text/select: empty removes the key */
  omitEmpty?: boolean;
  optionalTag?: boolean;
  suffix?: string;
  options?: (string | [string, string] | Option)[];
  /** json: what shape to accept */
  expect?: "object" | "stringMap" | "any";
  /** json: the value an emptied field takes (default: the key is removed) */
  emptyValue?: unknown;
  validate?: (v: never) => string;
  /** Runs inside the same update, after the value is set. */
  after?: (draft: Spec, old: never) => void;
  dim?: boolean;
  dimNote?: string;
};

export function Field(p: FieldProps) {
  const id = useId();
  const { readOnly } = useEditor();
  const [value, set] = useBound<unknown>(p.path);
  const type = p.type ?? "text";
  const [err, setErr] = useState("");
  const commit = (v: unknown) => set(v, p.after as never);
  const check = (v: unknown) => setErr(p.validate ? p.validate(v as never) : "");
  const wide = p.wide ?? (type === "textarea" || type === "json" || type === "lines");
  const cls = ["field", wide && "wide", p.dim && "dim"].filter(Boolean).join(" ");
  const describedBy = [p.help && `${id}-help`, err && `${id}-err`].filter(Boolean).join(" ") || undefined;
  const common = {
    id,
    disabled: readOnly,
    "data-path": p.path,
    "aria-describedby": describedBy,
    "aria-invalid": err ? true : undefined,
    placeholder: p.placeholder,
    className: p.mono ? "mono" : undefined,
  };

  const help = p.help ? (
    <p className="help" id={`${id}-help`}>
      {p.help}
    </p>
  ) : null;
  const footer = (
    <>
      {help}
      {p.dim && p.dimNote ? <p className="dim-note">{p.dimNote}</p> : null}
      {err ? (
        <p className="field-error" id={`${id}-err`}>
          {err}
        </p>
      ) : null}
    </>
  );

  if (type === "toggle") {
    return (
      <div className={`${cls} toggle-field`}>
        <label className="switch">
          <input
            type="checkbox"
            role="switch"
            id={id}
            data-path={p.path}
            disabled={readOnly}
            checked={Boolean(value)}
            onChange={(e) => commit(e.target.checked)}
          />
          <span className="switch-track" aria-hidden="true" />
          <span className="switch-label">{p.label}</span>
        </label>
        {footer}
      </div>
    );
  }

  let control: ReactNode;
  switch (type) {
    case "text":
    case "url":
      control = (
        <input
          {...common}
          type={type}
          autoComplete="off"
          spellCheck={false}
          value={(value as string) ?? ""}
          onChange={(e) => {
            check(e.target.value);
            commit(p.omitEmpty && e.target.value === "" ? undefined : e.target.value);
          }}
          onBlur={(e) => check(e.target.value)}
        />
      );
      break;
    case "textarea":
      control = (
        <textarea
          {...common}
          rows={p.rows ?? 4}
          spellCheck={!p.mono}
          value={(value as string) ?? ""}
          onChange={(e) => {
            check(e.target.value);
            commit(p.omitEmpty && e.target.value === "" ? undefined : e.target.value);
          }}
        />
      );
      break;
    case "number":
      control = <NumberInput common={common} p={p} value={value as number | null} commit={commit} setErr={setErr} />;
      break;
    case "select": {
      const list = opts(p.options ?? []);
      const cur = value == null ? "" : String(value);
      if (!list.some((o) => o.value === cur)) list.push({ value: cur, label: cur === "" ? "(none)" : `${cur} (custom)` });
      control = (
        <select {...common} value={cur} onChange={(e) => commit(p.omitEmpty && e.target.value === "" ? undefined : e.target.value)}>
          {list.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    }
    case "csv":
    case "lines":
    case "args":
    case "json":
      control = <TextShape type={type} common={common} p={p} value={value} commit={commit} setErr={setErr} />;
      break;
    case "slider":
      control = (
        <div className="slider-row">
          <input
            {...common}
            type="range"
            min={p.min ?? 0}
            max={p.max ?? 1}
            step={p.step ?? 0.05}
            value={Number(value ?? 0)}
            onChange={(e) => commit(parseFloat(e.target.value))}
          />
          <output htmlFor={id} className="slider-value mono">
            {String(value ?? "")}
          </output>
        </div>
      );
      break;
  }

  return (
    <div className={cls}>
      <label htmlFor={id} className="label">
        {p.label}
        {p.optionalTag ? <span className="optional-tag">optional</span> : null}
      </label>
      {p.suffix ? (
        <div className="input-suffix">
          {control}
          <span className="suffix">{p.suffix}</span>
        </div>
      ) : (
        control
      )}
      {footer}
    </div>
  );
}

type Common = Record<string, unknown>;

/** Numbers keep their own text while typing ("1.", "", "-"). */
function NumberInput({
  common,
  p,
  value,
  commit,
  setErr,
}: {
  common: Common;
  p: FieldProps;
  value: number | null;
  commit: (v: unknown) => void;
  setErr: (m: string) => void;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    // Changed from elsewhere (restore, quick fill): show the new value.
    setSeen(value);
    if (Number(text) !== value) setText(value == null ? "" : String(value));
  }
  return (
    <input
      {...common}
      type="number"
      inputMode={p.float ? "decimal" : "numeric"}
      min={p.min}
      max={p.max}
      step={p.step ?? (p.float ? "any" : 1)}
      value={text}
      onChange={(e) => {
        const raw = e.target.value.trim();
        setText(e.target.value);
        if (raw === "") {
          setErr("");
          setSeen(p.optional ? null : 0);
          commit(p.optional ? null : 0);
          return;
        }
        const n = p.float ? parseFloat(raw) : parseInt(raw, 10);
        if (Number.isNaN(n)) return setErr("Enter a number");
        if (p.min != null && n < p.min) setErr(`Minimum is ${p.min}`);
        else if (p.max != null && n > p.max) setErr(`Maximum is ${p.max}`);
        else setErr(p.validate ? p.validate(n as never) : "");
        setSeen(n);
        commit(n);
      }}
    />
  );
}

/** Text that parses into a list or JSON; keeps the raw text while typing. */
function TextShape({
  type,
  common,
  p,
  value,
  commit,
  setErr,
}: {
  type: "csv" | "lines" | "args" | "json";
  common: Common;
  p: FieldProps;
  value: unknown;
  commit: (v: unknown) => void;
  setErr: (m: string) => void;
}) {
  const format = (v: unknown): string => {
    if (type === "json") return v == null || (isPlainObject(v) && Object.keys(v).length === 0) ? "" : JSON.stringify(v, null, 2);
    const list = Array.isArray(v) ? (v as string[]) : [];
    if (type === "csv") return list.join(", ");
    if (type === "lines") return list.join("\n");
    return list.some((a) => /\s/.test(a)) ? list.join("\n") : list.join(" ");
  };
  const [text, setText] = useState(() => format(value));
  const [seen, setSeen] = useState(() => JSON.stringify(value ?? null));
  const now = JSON.stringify(value ?? null);
  if (now !== seen) {
    setSeen(now);
    setText(format(value));
  }
  const parse = (t: string): { ok: true; v: unknown } | { ok: false; err: string } => {
    if (type === "csv") return { ok: true, v: t.split(",").map((s) => s.trim()).filter(Boolean) };
    if (type === "lines") return { ok: true, v: t.split("\n").map((s) => s.trim()).filter(Boolean) };
    if (type === "args") {
      const parts = t.includes("\n") ? t.split("\n").map((s) => s.trim()) : t.split(/\s+/);
      return { ok: true, v: parts.filter(Boolean) };
    }
    if (t.trim() === "") return { ok: true, v: p.emptyValue === undefined ? undefined : structuredClone(p.emptyValue) };
    let v: unknown;
    try {
      v = JSON.parse(t);
    } catch (e) {
      return { ok: false, err: `Invalid JSON: ${(e as Error).message}` };
    }
    if ((p.expect === "object" || p.expect === "stringMap") && !isPlainObject(v)) return { ok: false, err: "Must be a JSON object { … }" };
    if (p.expect === "stringMap" && Object.values(v as object).some((x) => typeof x !== "string")) {
      return { ok: false, err: "All values must be strings" };
    }
    return { ok: true, v };
  };
  const onChange = (t: string) => {
    setText(t);
    const r = parse(t);
    if (!r.ok) return setErr(r.err);
    setErr("");
    setSeen(JSON.stringify(r.v ?? null));
    commit(r.v);
  };
  if (type === "csv") {
    return <input {...common} type="text" autoComplete="off" spellCheck={false} value={text} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <textarea
      {...common}
      className="mono"
      rows={p.rows ?? (type === "args" ? 2 : type === "lines" ? 3 : 4)}
      spellCheck={false}
      value={text}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function RadioCards({
  path,
  label,
  help,
  options,
}: {
  path: string;
  label: string;
  help?: string;
  options: { value: string; title: string; desc: string; tag?: boolean }[];
}) {
  const name = useId();
  const { readOnly } = useEditor();
  const [value, set] = useBound<string>(path);
  return (
    <fieldset className="field wide radio-cards">
      <legend className="label">{label}</legend>
      {help ? <p className="help">{help}</p> : null}
      <div className={`rcards${options.length > 3 ? " rcards-4" : ""}`}>
        {options.map((o) => (
          <label key={o.value} className={`rcard${value === o.value ? " selected" : ""}`}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={readOnly} onChange={() => set(o.value)} />
            <span className="rcard-head">
              <span className="rcard-title">{o.title}</span>
              {o.tag ? <code className="rcard-tag">{o.value}</code> : null}
            </span>
            <span className="rcard-desc">{o.desc}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function CheckGroup({
  path,
  label,
  help,
  options,
  emptyText,
}: {
  path: string;
  label: string;
  help?: string;
  options: (string | Option)[];
  emptyText?: string;
}) {
  const { readOnly } = useEditor();
  const [value, set] = useBound<string[]>(path);
  const cur = new Set(value ?? []);
  const list = opts(options);
  return (
    <fieldset className="field wide check-group">
      <legend className="label">{label}</legend>
      {help ? <p className="help">{help}</p> : null}
      {list.length === 0 ? (
        <p className="muted small">{emptyText ?? "Nothing to choose from yet."}</p>
      ) : (
        <div className="checks">
          {list.map((o) => (
            <label key={o.value} className="check">
              <input
                type="checkbox"
                disabled={readOnly}
                checked={cur.has(o.value)}
                onChange={(e) => {
                  const next = (value ?? []).filter((v) => v !== o.value);
                  if (e.target.checked) next.push(o.value);
                  set(next);
                }}
              />
              <span className="mono">{o.label}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export function Section({ title, desc, right, children }: { title?: string; desc?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="ed-card">
      {title || right ? (
        <div className="ed-card-title-row">
          {title ? <h2 className="ed-card-title">{title}</h2> : null}
          {right}
        </div>
      ) : null}
      {desc ? <p className="ed-card-desc">{desc}</p> : null}
      <div className="grid">{children}</div>
    </section>
  );
}

/** A link-styled button that jumps to another step. */
export function StepLink({ step, children }: { step: string; children: ReactNode }) {
  const { goTo } = useEditor();
  return (
    <button type="button" className="linklike" onClick={() => goTo(step)}>
      {children}
    </button>
  );
}

export const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const nameCheck = (v: string) => (NAME_RE.test(v ?? "") ? "" : "Use letters, digits, - or _");

export function Callout({ kind, children }: { kind: "info" | "warn" | "danger"; children: ReactNode }) {
  return (
    <div className={`callout callout-${kind}`} role={kind === "danger" ? "alert" : undefined}>
      {children}
    </div>
  );
}

export function CodeBlock({ text, lang }: { text: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="code-wrap">
      {lang ? <span className="code-lang">{lang}</span> : null}
      <button
        type="button"
        className="btn secondary small code-copy"
        onClick={async () => {
          await navigator.clipboard.writeText(text).catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <pre className="code">
        <code>{text}</code>
      </pre>
    </div>
  );
}

/** Editor for an array of objects at `path`. */
export function ListEditor<T>({
  path,
  title,
  help,
  noun = "item",
  addLabel = "Add",
  empty = "Nothing here yet.",
  reorder,
  itemLabel,
  newItem,
  renderItem,
  extraActions,
}: {
  path: string;
  title?: string;
  help?: ReactNode;
  noun?: string;
  addLabel?: string;
  empty?: string;
  reorder?: boolean;
  itemLabel: (item: T, i: number) => string;
  newItem: () => T;
  renderItem: (item: T, i: number, itemPath: string) => ReactNode;
  extraActions?: ReactNode;
}) {
  const { readOnly, update } = useEditor();
  const [items] = useBound<T[]>(path);
  const list = items ?? [];
  const mutate = (fn: (arr: T[]) => void) =>
    update((d) => {
      let arr = getPath(d, path) as T[] | undefined;
      if (!Array.isArray(arr)) {
        arr = [];
        setPath(d, path, arr);
      }
      fn(arr);
    });
  return (
    <div className="field wide list-editor">
      {title ? (
        <div className="list-editor-head">
          <h3 className="subhead">{title}</h3>
          <span className="count-badge">{list.length}</span>
        </div>
      ) : null}
      {help ? <p className="help">{help}</p> : null}
      <div className="list">
        {list.length === 0 ? <p className="list-empty">{empty}</p> : null}
        {list.map((item, i) => (
          <div className="list-item" key={i}>
            <div className="list-item-head">
              <span className="list-item-index mono">{String(i + 1).padStart(2, "0")}</span>
              <span className="list-item-title">{itemLabel(item, i)}</span>
              {readOnly ? null : (
                <div className="list-item-actions">
                  {reorder ? (
                    <>
                      <button type="button" className="btn secondary small" aria-label={`Move ${noun} ${i + 1} up`} disabled={i === 0}
                        onClick={() => mutate((a) => ([a[i - 1], a[i]] = [a[i], a[i - 1]]))}>
                        ↑
                      </button>
                      <button type="button" className="btn secondary small" aria-label={`Move ${noun} ${i + 1} down`} disabled={i === list.length - 1}
                        onClick={() => mutate((a) => ([a[i + 1], a[i]] = [a[i], a[i + 1]]))}>
                        ↓
                      </button>
                    </>
                  ) : null}
                  <button type="button" className="btn danger small" aria-label={`Remove ${noun} ${i + 1}`} onClick={() => mutate((a) => a.splice(i, 1))}>
                    Remove
                  </button>
                </div>
              )}
            </div>
            <div className="grid list-item-body">{renderItem(item, i, `${path}.${i}`)}</div>
          </div>
        ))}
      </div>
      {readOnly ? null : (
        <div className="list-add">
          <button type="button" className="btn secondary small" onClick={() => mutate((a) => void a.push(newItem()))}>
            + {addLabel}
          </button>
          {extraActions}
        </div>
      )}
    </div>
  );
}
