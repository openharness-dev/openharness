"use client";
// The editor's form kit: every control is bound to a dotted path in the spec
// (like the original builder's field() helper) and edits go through the
// editor context, which clones the spec, applies the change, then autosaves
// and revalidates.
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import {
  ActionableNotification,
  Button,
  Checkbox,
  CheckboxGroup,
  CodeSnippet,
  Column,
  Grid,
  InlineNotification,
  Layer,
  NumberInput,
  RadioTile,
  Select,
  SelectItem,
  Slider,
  Stack,
  Tag,
  TextArea,
  TextInput,
  Tile,
  TileGroup,
  Toggle,
} from "@carbon/react";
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

/** A full-width cell of a section's Carbon grid. */
export function Wide({ children }: { children: ReactNode }) {
  return (
    <Column sm={4} md={8} lg={16}>
      {children}
    </Column>
  );
}

/** A half-width cell of a section's Carbon grid (full width on phones). */
export function Half({ children }: { children: ReactNode }) {
  return (
    <Column sm={4} md={4} lg={8}>
      {children}
    </Column>
  );
}

/** Carbon helper text, for controls that have no helperText prop. */
export function Help({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p className="cds--form__helper-text" id={id}>
      {children}
    </p>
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
  // Units go in the label ("Request timeout (sec)"), Carbon's convention.
  const labelText = `${p.label}${p.suffix ? ` (${p.suffix})` : ""}${p.optionalTag ? " (optional)" : ""}`;
  // What every Carbon control here shares: the label, the help (Carbon's
  // helper text), the error (invalid/invalidText) and read-only mode.
  const shared: Shared = {
    id,
    "data-path": p.path,
    disabled: readOnly,
    labelText,
    helperText: p.help,
    invalid: Boolean(err),
    invalidText: err,
    placeholder: p.placeholder,
  };

  if (type === "toggle") {
    // hideLabel puts the label beside the switch instead of On/Off.
    return (
      <Cell>
        <Stack gap={3}>
          <Toggle
            id={id}
            data-path={p.path}
            labelText={p.label}
            hideLabel
            disabled={readOnly}
            toggled={Boolean(value)}
            onToggle={(on) => commit(on)}
            aria-describedby={p.help ? `${id}-help` : undefined}
          />
          {p.help ? <Help id={`${id}-help`}>{p.help}</Help> : null}
          {dimNote}
        </Stack>
      </Cell>
    );
  }

  let control: ReactNode;
  switch (type) {
    case "text":
    case "url":
      control = (
        <TextInput
          {...shared}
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
        <TextArea
          {...shared}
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
      control = <NumberField shared={shared} p={p} value={value as number | null} commit={commit} setErr={setErr} />;
      break;
    case "select": {
      const list = opts(p.options ?? []);
      const cur = value == null ? "" : String(value);
      if (!list.some((o) => o.value === cur)) list.push({ value: cur, label: cur === "" ? "(none)" : `${cur} (custom)` });
      control = (
        <Select {...shared} value={cur} onChange={(e) => commit(p.omitEmpty && e.target.value === "" ? undefined : e.target.value)}>
          {list.map((o) => (
            <SelectItem key={o.value} value={o.value} text={o.label} />
          ))}
        </Select>
      );
      break;
    }
    case "csv":
    case "lines":
    case "args":
    case "json":
      control = <TextShape type={type} shared={shared} p={p} value={value} commit={commit} setErr={setErr} />;
      break;
    case "slider":
      control = (
        <>
          <Slider
            id={id}
            labelText={labelText}
            disabled={readOnly}
            min={p.min ?? 0}
            max={p.max ?? 1}
            step={p.step ?? 0.05}
            value={Number(value ?? 0)}
            onChange={({ value: v }) => commit(v)}
            aria-describedby={p.help ? `${id}-help` : undefined}
          />
          {p.help ? <Help id={`${id}-help`}>{p.help}</Help> : null}
        </>
      );
      break;
  }

  return (
    <Cell>
      {dimNote || type === "slider" ? (
        <Stack gap={3}>
          {control}
          {dimNote}
        </Stack>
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
  labelText: string;
  helperText?: ReactNode;
  invalid: boolean;
  invalidText: string;
  placeholder?: string;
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
  const { labelText, ...rest } = shared;
  return (
    <NumberInput
      {...rest}
      label={labelText}
      type="number"
      allowEmpty
      inputMode={p.float ? "decimal" : "numeric"}
      min={p.min}
      max={p.max}
      step={p.step ?? 1}
      value={text}
      onChange={(e, state) => {
        // Typing gives the input's own text; the steppers give a number.
        const target = e.target;
        apply(target instanceof HTMLInputElement ? target.value : String(state.value));
      }}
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
  if (type === "csv") {
    return (
      <TextInput
        {...shared}
        type="text"
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <TextArea
      {...shared}
      rows={p.rows ?? (type === "args" ? 2 : type === "lines" ? 3 : 4)}
      spellCheck={false}
      value={text}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export type TileOption = { value: string; title: string; desc: string; tag?: boolean };

/** Carbon radio tiles with a title, an optional value tag and a description. */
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
  return (
    <Wide>
      <TileGroup legend={label} name={name} valueSelected={value} disabled={disabled} onChange={(v) => onChange(String(v))}>
        <Stack gap={3}>
          {help ? <Help>{help}</Help> : null}
          {options.map((o) => (
            <RadioTile key={o.value} id={`${name}-${o.value}`} value={o.value} disabled={disabled}>
              <Stack as="span" gap={2}>
                <span className="cds--type-heading-compact-01">
                  {o.title}
                  {o.tag ? (
                    <>
                      {" "}
                      <code>{o.value}</code>
                    </>
                  ) : null}
                </span>
                <span className="cds--type-body-compact-01">{o.desc}</span>
              </Stack>
            </RadioTile>
          ))}
        </Stack>
      </TileGroup>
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
      <CheckboxGroup legendText={label} helperText={help}>
        {list.length === 0 ? (
          <p className="cds--type-body-compact-01">{emptyText ?? "Nothing to choose from yet."}</p>
        ) : (
          list.map((o) => (
            <Checkbox
              key={o.value}
              id={`${gid}-${o.value}`}
              labelText={<code>{o.label}</code>}
              disabled={readOnly}
              checked={cur.has(o.value)}
              onChange={(_, { checked }) => {
                const next = (value ?? []).filter((v) => v !== o.value);
                if (checked) next.push(o.value);
                set(next);
              }}
            />
          ))
        )}
      </CheckboxGroup>
    </Wide>
  );
}

/** A section of a step: a Carbon tile with a heading, then its fields on
 *  Carbon's grid (Half and Wide cells). Layer gives the fields the next
 *  field colour so they stand out on the tile. */
export function Section({ title, desc, right, children }: { title?: string; desc?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <Tile>
      <Layer>
        <Grid narrow withRowGap>
          {title || desc || right ? (
            <Wide>
              <Stack gap={3}>
                {title ? <h2 className="cds--type-productive-heading-03">{title}</h2> : null}
                {right}
                {desc ? <p className="cds--type-body-long-01">{desc}</p> : null}
              </Stack>
            </Wide>
          ) : null}
          {children}
        </Grid>
      </Layer>
    </Tile>
  );
}

/** A ghost button that jumps to another step. */
export function StepLink({ step, children }: { step: string; children: ReactNode }) {
  const { goTo } = useEditor();
  return (
    <Button kind="ghost" size="sm" onClick={() => goTo(step)}>
      {children}
    </Button>
  );
}

export const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const nameCheck = (v: string) => (NAME_RE.test(v ?? "") ? "" : "Use letters, digits, - or _");

const CALLOUT_KIND = { info: "info", warn: "warning", danger: "error" } as const;

export function Callout({ kind, children }: { kind: "info" | "warn" | "danger"; children: ReactNode }) {
  return (
    <InlineNotification kind={CALLOUT_KIND[kind]} lowContrast hideCloseButton role={kind === "danger" ? "alert" : "status"}>
      <div>{children}</div>
    </InlineNotification>
  );
}

export function CodeBlock({ text, lang, wrap, label }: { text: string; lang?: string; wrap?: boolean; label?: string }) {
  return (
    <Stack gap={3}>
      {lang ? <span className="cds--label">{lang}</span> : null}
      <CodeSnippet
        type="multi"
        wrapText={wrap}
        feedback="Copied"
        copyButtonDescription="Copy"
        maxCollapsedNumberOfRows={60}
        aria-label={label ?? (lang ? `${lang} code` : "Code")}
      >
        {text}
      </CodeSnippet>
    </Stack>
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
      <Stack gap={5}>
        {title || help ? (
          <Stack gap={3}>
            {title ? (
              <Stack orientation="horizontal" gap={3}>
                <h3 className="cds--type-productive-heading-02">{title}</h3>
                <Tag size="sm" type="gray">
                  {list.length}
                </Tag>
              </Stack>
            ) : null}
            {help ? <Help>{help}</Help> : null}
          </Stack>
        ) : null}
        {list.length === 0 ? <p className="cds--type-body-compact-01">{empty}</p> : null}
        {list.map((item, i) => (
          <Tile key={keys[i]}>
            <Layer>
              <Stack gap={5}>
                <Stack gap={3}>
                  <p className="cds--type-heading-compact-01">
                    <span className="cds--type-label-01">{String(i + 1).padStart(2, "0")}</span> {itemLabel(item, i)}
                  </p>
                  {readOnly ? null : (
                    <Stack orientation="horizontal" gap={3}>
                      {reorder ? (
                        <>
                          <Button kind="tertiary" size="sm" aria-label={`Move ${noun} ${i + 1} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                            ↑
                          </Button>
                          <Button
                            kind="tertiary"
                            size="sm"
                            aria-label={`Move ${noun} ${i + 1} down`}
                            disabled={i === list.length - 1}
                            onClick={() => move(i, i + 1)}
                          >
                            ↓
                          </Button>
                        </>
                      ) : null}
                      <Button kind="danger--tertiary" size="sm" aria-label={`Remove ${noun} ${i + 1}`} onClick={() => remove(i)}>
                        Remove
                      </Button>
                    </Stack>
                  )}
                </Stack>
                <Grid narrow withRowGap>
                  {renderItem(item, i, `${path}.${i}`)}
                </Grid>
              </Stack>
            </Layer>
          </Tile>
        ))}
        {removed ? (
          <ActionableNotification
            inline
            kind="info"
            lowContrast
            hideCloseButton
            hasFocus={false}
            role="status"
            subtitle={`Removed ${removed.label || noun}.`}
            actionButtonLabel="Undo"
            onActionButtonClick={undo}
          />
        ) : null}
        {readOnly ? null : (
          <Stack orientation="horizontal" gap={3}>
            <Button kind="tertiary" size="sm" onClick={() => mutate((a) => void a.push(newItem()))}>
              + {addLabel}
            </Button>
            {extraActions}
          </Stack>
        )}
      </Stack>
    </Wide>
  );
}
