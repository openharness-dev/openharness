"use client";
// The editor's form kit: every control is bound to a dotted path in the spec
// (like the original builder's field() helper) and edits go through the
// editor context, which clones the spec, applies the change, then autosaves
// and revalidates.
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { ArrowDownIcon, ArrowUpIcon, InfoIcon, PlusIcon, TrashIcon, WarningCircleIcon, WarningIcon } from "@phosphor-icons/react/ssr";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CodeBlock as CopyBlock } from "@/components/code-block";
import { cn } from "@/lib/utils";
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
  /** Autosave state, so steps can explain why something waits on it. */
  status: "saved" | "unsaved" | "saving" | "conflict" | "error" | "readonly";
  /** True when the validator couldn't be reached; errors is [] then. */
  validationDown: boolean;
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

/** A full-width cell of a section's two-column grid. */
export function Wide({ children }: { children: ReactNode }) {
  return <div className="min-w-0 md:col-span-2">{children}</div>;
}

/** A half-width cell of a section's two-column grid (full width on phones). */
export function Half({ children }: { children: ReactNode }) {
  return <div className="min-w-0">{children}</div>;
}

/** Helper text under a control. */
export function Help({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p className="text-xs text-muted-foreground" id={id}>
      {children}
    </p>
  );
}

/** A label over its control, then the error (if any) or the helper text. */
function Labelled({ id, label, help, err, children }: { id: string; label: string; help?: ReactNode; err: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {err ? (
        <p id={`${id}-note`} className="text-xs font-medium text-foreground">
          {err}
        </p>
      ) : help ? (
        <p id={`${id}-note`} className="text-xs text-muted-foreground">
          {help}
        </p>
      ) : null}
    </div>
  );
}

export function Field(p: FieldProps) {
  const id = useId();
  const { readOnly } = useEditor();
  const [value, set] = useBound<unknown>(p.path);
  const type = p.type ?? "text";
  const [err, setErr] = useState("");
  const commit = (v: unknown) => set(v, p.after as never);
  const check = (v: unknown) => setErr(p.validate ? p.validate(v as never) : "");
  const wide = p.wide ?? (type === "textarea" || type === "json" || type === "lines");
  const Cell = wide ? Wide : Half;
  const dimNote = p.dim && p.dimNote ? <Help>{p.dimNote}</Help> : null;
  // Units go in the label ("Request timeout (sec)").
  const labelText = `${p.label}${p.suffix ? ` (${p.suffix})` : ""}${p.optionalTag ? " (optional)" : ""}`;
  // What every control here shares: its id, the spec path, read-only mode,
  // the error state and the note (error or help) it is described by.
  const shared: Shared = {
    id,
    "data-path": p.path,
    disabled: readOnly,
    "aria-invalid": err ? true : undefined,
    "aria-describedby": err || p.help ? `${id}-note` : undefined,
  };
  const mono = p.mono ? "font-mono" : undefined;

  if (type === "toggle") {
    // The label sits beside the switch.
    return (
      <Cell>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Switch
              id={id}
              data-path={p.path}
              disabled={readOnly}
              checked={Boolean(value)}
              onCheckedChange={(on) => commit(on)}
              aria-describedby={p.help ? `${id}-help` : undefined}
            />
            <Label htmlFor={id}>{p.label}</Label>
          </div>
          {p.help ? <Help id={`${id}-help`}>{p.help}</Help> : null}
          {dimNote}
        </div>
      </Cell>
    );
  }

  let control: ReactNode;
  switch (type) {
    case "text":
    case "url":
      control = (
        <Labelled id={id} label={labelText} help={p.help} err={err}>
          <Input
            {...shared}
            placeholder={p.placeholder}
            type={type}
            className={mono}
            autoComplete="off"
            spellCheck={false}
            value={(value as string) ?? ""}
            onChange={(e) => {
              check(e.target.value);
              commit(p.omitEmpty && e.target.value === "" ? undefined : e.target.value);
            }}
            onBlur={(e) => check(e.target.value)}
          />
        </Labelled>
      );
      break;
    case "textarea":
      control = (
        <Labelled id={id} label={labelText} help={p.help} err={err}>
          <Textarea
            {...shared}
            placeholder={p.placeholder}
            className={mono}
            rows={p.rows ?? 4}
            spellCheck={!p.mono}
            value={(value as string) ?? ""}
            onChange={(e) => {
              check(e.target.value);
              commit(p.omitEmpty && e.target.value === "" ? undefined : e.target.value);
            }}
          />
        </Labelled>
      );
      break;
    case "number":
      control = (
        <Labelled id={id} label={labelText} help={p.help} err={err}>
          <NumberField shared={shared} p={p} value={value as number | null} commit={commit} setErr={setErr} />
        </Labelled>
      );
      break;
    case "select": {
      const list = opts(p.options ?? []);
      const cur = value == null ? "" : String(value);
      if (!list.some((o) => o.value === cur)) list.push({ value: cur, label: cur === "" ? "(none)" : `${cur} (custom)` });
      control = (
        <Labelled id={id} label={labelText} help={p.help} err={err}>
          <NativeSelect
            {...shared}
            className="w-full"
            value={cur}
            onChange={(e) => commit(p.omitEmpty && e.target.value === "" ? undefined : e.target.value)}
          >
            {list.map((o) => (
              <NativeSelectOption key={o.value} value={o.value}>
                {o.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Labelled>
      );
      break;
    }
    case "csv":
    case "lines":
    case "args":
    case "json":
      control = (
        <Labelled id={id} label={labelText} help={p.help} err={err}>
          <TextShape type={type} shared={shared} p={p} value={value} commit={commit} setErr={setErr} />
        </Labelled>
      );
      break;
    case "slider": {
      const v = Number(value ?? 0);
      control = (
        <div className="flex flex-col gap-2">
          <Label htmlFor={id}>{labelText}</Label>
          <div className="flex items-center gap-3">
            <input
              id={id}
              type="range"
              className="h-4 w-full min-w-0 accent-foreground disabled:opacity-50"
              disabled={readOnly}
              min={p.min ?? 0}
              max={p.max ?? 1}
              step={p.step ?? 0.05}
              value={v}
              onChange={(e) => commit(Number(e.target.value))}
              aria-describedby={p.help ? `${id}-help` : undefined}
            />
            <output htmlFor={id} className="w-10 text-right font-mono text-xs tabular-nums">
              {v}
            </output>
          </div>
          {p.help ? <Help id={`${id}-help`}>{p.help}</Help> : null}
        </div>
      );
      break;
    }
  }

  return (
    <Cell>
      {dimNote ? (
        <div className="flex flex-col gap-2">
          {control}
          {dimNote}
        </div>
      ) : (
        control
      )}
    </Cell>
  );
}

type Shared = {
  id: string;
  "data-path": string;
  disabled: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

/** Numbers keep their own text while typing ("1.", "", "-"). */
function NumberField({
  shared,
  p,
  value,
  commit,
  setErr,
}: {
  shared: Shared;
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
  const apply = (typed: string) => {
    const raw = typed.trim();
    setText(typed);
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
  };
  return (
    <Input
      {...shared}
      placeholder={p.placeholder}
      type="number"
      inputMode={p.float ? "decimal" : "numeric"}
      min={p.min}
      max={p.max}
      step={p.step ?? 1}
      value={text}
      // Typing and the browser's steppers both give the input's own text.
      onChange={(e) => apply(e.target.value)}
    />
  );
}

/** Text that parses into a list or JSON; keeps the raw text while typing. */
function TextShape({
  type,
  shared,
  p,
  value,
  commit,
  setErr,
}: {
  type: "csv" | "lines" | "args" | "json";
  shared: Shared;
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
  const mono = p.mono || type !== "csv" ? "font-mono" : undefined;
  if (type === "csv") {
    return (
      <Input
        {...shared}
        placeholder={p.placeholder}
        type="text"
        className={p.mono ? "font-mono" : undefined}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <Textarea
      {...shared}
      placeholder={p.placeholder}
      className={mono}
      rows={p.rows ?? (type === "args" ? 2 : type === "lines" ? 3 : 4)}
      spellCheck={false}
      value={text}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export type TileOption = { value: string; title: string; desc: string; tag?: boolean };

/** Radio cards: one bordered card per option with a title, an optional
 *  value tag and a description; the chosen card is outlined in ink. */
export function RadioTiles({
  name,
  label,
  help,
  value,
  disabled,
  onChange,
  options,
}: {
  name: string;
  label: string;
  help?: string;
  value: string;
  disabled?: boolean;
  onChange: (v: string) => void;
  options: TileOption[];
}) {
  const labelId = `${name}-label`;
  const helpId = `${name}-help`;
  return (
    <Wide>
      <div className="flex flex-col gap-2">
        <p id={labelId} className="text-xs leading-none">
          {label}
        </p>
        {help ? <Help id={helpId}>{help}</Help> : null}
        <RadioGroup
          name={name}
          value={value}
          disabled={disabled}
          onValueChange={(v) => onChange(String(v))}
          aria-labelledby={labelId}
          aria-describedby={help ? helpId : undefined}
          className={cn("grid gap-2", options.length >= 3 ? "lg:grid-cols-3" : "sm:grid-cols-2")}
        >
          {options.map((o) => (
            <Label
              key={o.value}
              htmlFor={`${name}-${o.value}`}
              className="cursor-pointer items-start gap-3 border bg-background p-3 leading-normal hover:bg-muted has-data-[state=checked]:border-foreground has-data-[state=checked]:bg-muted has-disabled:cursor-not-allowed"
            >
              <RadioGroupItem id={`${name}-${o.value}`} value={o.value} disabled={disabled} className="mt-0.5" />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium">
                  {o.title}
                  {o.tag ? (
                    <>
                      {" "}
                      <code className="font-mono text-xs">{o.value}</code>
                    </>
                  ) : null}
                </span>
                <span className="text-xs text-muted-foreground">{o.desc}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
      </div>
    </Wide>
  );
}

export function RadioCards({ path, label, help, options }: { path: string; label: string; help?: string; options: TileOption[] }) {
  const name = useId();
  const { readOnly } = useEditor();
  const [value, set] = useBound<string>(path);
  return <RadioTiles name={name} label={label} help={help} value={value} disabled={readOnly} onChange={(v) => set(v)} options={options} />;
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
  const gid = useId();
  const { readOnly } = useEditor();
  const [value, set] = useBound<string[]>(path);
  const cur = new Set(value ?? []);
  const list = opts(options);
  return (
    <Wide>
      <div role="group" aria-labelledby={`${gid}-label`} aria-describedby={help ? `${gid}-help` : undefined} className="flex flex-col gap-2">
        <p id={`${gid}-label`} className="text-xs leading-none">
          {label}
        </p>
        {list.length === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyText ?? "Nothing to choose from yet."}</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {list.map((o) => (
              <div key={o.value} className="flex items-center gap-2">
                <Checkbox
                  id={`${gid}-${o.value}`}
                  disabled={readOnly}
                  checked={cur.has(o.value)}
                  onCheckedChange={(c) => {
                    const next = (value ?? []).filter((v) => v !== o.value);
                    if (c === true) next.push(o.value);
                    set(next);
                  }}
                />
                <Label htmlFor={`${gid}-${o.value}`}>
                  <code className="font-mono">{o.label}</code>
                </Label>
              </div>
            ))}
          </div>
        )}
        {help ? <Help id={`${gid}-help`}>{help}</Help> : null}
      </div>
    </Wide>
  );
}

/** A section of a step: a card with a heading, an optional note on the
 *  right and a description, then its fields on a two-column grid (Half and
 *  Wide cells). */
export function Section({ title, desc, right, children }: { title?: string; desc?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      {title || desc || right ? (
        <CardHeader>
          {title ? <h2 className="text-sm font-semibold">{title}</h2> : null}
          {desc ? <CardDescription className="text-sm">{desc}</CardDescription> : null}
          {right ? <CardAction>{right}</CardAction> : null}
        </CardHeader>
      ) : null}
      <CardContent className="grid gap-4 text-sm md:grid-cols-2">{children}</CardContent>
    </Card>
  );
}

/** A ghost button that jumps to another step. */
export function StepLink({ step, children }: { step: string; children: ReactNode }) {
  const { goTo } = useEditor();
  return (
    <Button type="button" variant="ghost" size="sm" onClick={() => goTo(step)}>
      {children}
    </Button>
  );
}

export const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const nameCheck = (v: string) => (NAME_RE.test(v ?? "") ? "" : "Use letters, digits, - or _");

const CALLOUT_ICON = { info: InfoIcon, warn: WarningIcon, danger: WarningCircleIcon } as const;

export function Callout({ kind, children }: { kind: "info" | "warn" | "danger"; children: ReactNode }) {
  const Icon = CALLOUT_ICON[kind];
  return (
    <Alert role={kind === "danger" ? "alert" : "status"} className={cn("text-sm", kind === "danger" && "border-foreground")}>
      <Icon />
      <AlertDescription className="flex min-w-0 flex-col gap-2 text-sm text-foreground">{children}</AlertDescription>
    </Alert>
  );
}

export function CodeBlock({ text, lang, wrap, label }: { text: string; lang?: string; wrap?: boolean; label?: string }) {
  return (
    <div role="group" aria-label={label ?? (lang ? `${lang} code` : "Code")} className="flex min-w-0 flex-col gap-2">
      {lang ? <span className="text-xs text-muted-foreground">{lang}</span> : null}
      <CopyBlock className={cn("[&_pre]:max-h-[48rem] [&_pre]:overflow-y-auto", wrap && "[&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]")}>
        {text}
      </CopyBlock>
    </div>
  );
}

let listIdSeq = 0;
const newListId = () => `li-${++listIdSeq}`;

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

  // Stable keys that follow items through removes and reorders, so a
  // field's local state (a half-typed number, its error) stays with its
  // item. Kept in step with the list if it changes from elsewhere.
  const [ids, setIds] = useState<string[]>(() => list.map(() => newListId()));
  let keys = ids;
  if (ids.length !== list.length) {
    keys = list.length > ids.length ? [...ids, ...list.slice(ids.length).map(() => newListId())] : ids.slice(0, list.length);
    setIds(keys);
  }
  const move = (from: number, to: number) => {
    mutate((a) => ([a[from], a[to]] = [a[to], a[from]]));
    setIds((k) => {
      const n = [...k];
      [n[from], n[to]] = [n[to], n[from]];
      return n;
    });
  };

  // Removing autosaves at once, so offer an undo for a few seconds instead
  // of asking first.
  const [removed, setRemoved] = useState<{ item: T; index: number; id: string; label: string } | null>(null);
  useEffect(() => {
    if (!removed) return;
    const t = setTimeout(() => setRemoved(null), 8000);
    return () => clearTimeout(t);
  }, [removed]);
  const remove = (i: number) => {
    setRemoved({ item: structuredClone(list[i]), index: i, id: keys[i], label: itemLabel(list[i], i) });
    mutate((a) => void a.splice(i, 1));
    setIds((k) => k.filter((_, j) => j !== i));
  };
  const undo = () => {
    if (!removed) return;
    const { item, index, id } = removed;
    mutate((a) => void a.splice(Math.min(index, a.length), 0, item));
    setIds((k) => {
      const n = [...k];
      n.splice(Math.min(index, n.length), 0, id);
      return n;
    });
    setRemoved(null);
  };
  return (
    <Wide>
      <div className="flex flex-col gap-4">
        {title || help ? (
          <div className="flex flex-col gap-2">
            {title ? (
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{title}</h3>
                <Badge variant="secondary">{list.length}</Badge>
              </div>
            ) : null}
            {help ? <Help>{help}</Help> : null}
          </div>
        ) : null}
        {list.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : null}
        {list.map((item, i) => (
          <div key={keys[i]} className="flex flex-col gap-4 border bg-background p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 text-sm font-medium break-words">
                <span className="font-mono text-xs text-muted-foreground tabular-nums">{String(i + 1).padStart(2, "0")}</span> {itemLabel(item, i)}
              </p>
              {readOnly ? null : (
                <div className="flex flex-wrap items-center gap-1">
                  {reorder ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Move ${noun} ${i + 1} up`}
                        title={`Move ${noun} ${i + 1} up`}
                        disabled={i === 0}
                        onClick={() => move(i, i - 1)}
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Move ${noun} ${i + 1} down`}
                        title={`Move ${noun} ${i + 1} down`}
                        disabled={i === list.length - 1}
                        onClick={() => move(i, i + 1)}
                      >
                        <ArrowDownIcon />
                      </Button>
                    </>
                  ) : null}
                  <Button type="button" variant="outline" size="sm" aria-label={`Remove ${noun} ${i + 1}`} onClick={() => remove(i)}>
                    <TrashIcon data-icon="inline-start" />
                    Remove
                  </Button>
                </div>
              )}
            </div>
            <div className="grid gap-4 md:grid-cols-2">{renderItem(item, i, `${path}.${i}`)}</div>
          </div>
        ))}
        {removed ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 border bg-muted px-3 py-2 text-sm">
            <span className="flex items-center gap-2">
              <InfoIcon className="size-4 shrink-0" aria-hidden="true" />
              Removed {removed.label || noun}.
            </span>
            <Button type="button" variant="outline" size="sm" onClick={undo}>
              Undo
            </Button>
          </div>
        ) : null}
        {readOnly ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => mutate((a) => void a.push(newItem()))}>
              <PlusIcon data-icon="inline-start" />
              {addLabel}
            </Button>
            {extraActions}
          </div>
        )}
      </div>
    </Wide>
  );
}
