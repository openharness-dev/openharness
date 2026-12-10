"use client";
// Test (a live test instance and chat) and Build & download. Both talk to Go
// services the app proxies on the same origin: the builder (/api/catalog,
// /api/build) and, for test instances, the sandboxed preview service
// (/api/preview and the preview's /v1/chat/completions stream).
//
// State lives in ShipProvider so a running test instance, its conversation
// and the chosen target survive moving between steps.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowClockwiseIcon, ArrowRightIcon, CheckCircleIcon, DownloadSimpleIcon, PaperPlaneRightIcon, PlayIcon, StopIcon } from "@phosphor-icons/react/ssr";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Field as TextField } from "@/components/form";
import { Busy } from "@/components/page";
import { cn } from "@/lib/utils";
import type { Spec } from "@/lib/spec.generated";
import { Callout, CodeBlock, Half, Help, RadioTiles, Section, Wide, useEditor } from "../fields";
import { stepOfError } from "../errors";
import { buildDraft } from "@/app/(app)/harnesses/actions";
import { untilBuilt } from "@/lib/until-built";

type Target = { os: string; arch: string; family?: string; label: string; archLabel?: string };
type BuilderInfo = { public: boolean; targets: Target[]; hostTarget: { os: string; arch: string } | null };

type Message = {
  role: "user" | "assistant";
  content: string;
  activity?: string;
  pending?: boolean;
  error?: string;
  traceId?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
};

type Preview = {
  baseUrl: string | null;
  snapshot: string;
  sessionMode: string;
  headerName: string;
  modelId: string;
  sessionId: string;
  notes: string[];
  messages: Message[];
};

type BuildResultView = { filename: string; size: number; label: string; os: string; docker: boolean };
type BuildState = { busy: boolean; startedAt: number; error: string; errors: string[]; result: BuildResultView | null };
type TestStart = { starting: boolean; startedAt: number; errors: string[]; error: string };

type ShipState = {
  /** Build progress and result: kept here so they survive switching steps. */
  build: BuildState;
  setBuild: (fn: (b: BuildState) => BuildState) => void;
  /** Aborted when the editor unmounts, so a build poll doesn't outlive it. */
  lifetime: AbortSignal;
  testStart: TestStart;
  setTestStart: (fn: (t: TestStart) => TestStart) => void;
  /** The chat stream in flight, if any (survives switching steps). */
  chatAbort: React.RefObject<AbortController | null>;
  chatBusy: boolean;
  setChatBusy: (b: boolean) => void;
  info: BuilderInfo | null;
  infoError: string;
  preview: Preview | null;
  setPreview: (fn: (p: Preview | null) => Preview | null) => void;
  /** The test key lives only in this browser tab's memory: never saved, never built in. */
  apiKey: string;
  setApiKey: (k: string) => void;
  target: string;
  setTarget: (t: string) => void;
  docker: boolean;
  setDocker: (d: boolean) => void;
};

const Ship = createContext<ShipState | null>(null);
const useShip = () => {
  const s = useContext(Ship);
  if (!s) throw new Error("useShip outside ShipProvider");
  return s;
};

const newSession = () => crypto.randomUUID();

/** Seconds since `startedAt`, ticking while `running`. */
function useElapsed(running: boolean, startedAt: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  return running ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
}

export function ShipProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<BuilderInfo | null>(null);
  const [infoError, setInfoError] = useState("");
  const [preview, setPreviewState] = useState<Preview | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [target, setTarget] = useState("");
  const [docker, setDocker] = useState(false);
  const [build, setBuild] = useState<BuildState>({ busy: false, startedAt: 0, error: "", errors: [], result: null });
  const [testStart, setTestStart] = useState<TestStart>({ starting: false, startedAt: 0, errors: [], error: "" });
  const [chatBusy, setChatBusy] = useState(false);
  const chatAbort = useRef<AbortController | null>(null);
  const [lifetime] = useState(() => new AbortController());
  useEffect(
    () => () => {
      lifetime.abort();
      chatAbort.current?.abort();
    },
    [lifetime],
  );

  useEffect(() => {
    let cancelled = false;
    fetch("/api/catalog", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: BuilderInfo) => !cancelled && setInfo({ public: Boolean(j.public), targets: j.targets ?? [], hostTarget: j.hostTarget ?? null }))
      .catch(() => !cancelled && setInfoError("The build service is not reachable right now."));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Ship.Provider
      value={{
        build,
        setBuild,
        lifetime: lifetime.signal,
        testStart,
        setTestStart,
        chatAbort,
        chatBusy,
        setChatBusy,
        info,
        infoError,
        preview,
        setPreview: setPreviewState,
        apiKey,
        setApiKey,
        target,
        setTarget,
        docker,
        setDocker,
      }}
    >
      {children}
    </Ship.Provider>
  );
}

/** Environment variables the binary reads (for the test note and "how to run"). */
function envVarsUsed(s: Spec): { name: string; why: string }[] {
  const out: { name: string; why: string }[] = [];
  const add = (name: string | undefined, why: string) => {
    if (name && !out.some((e) => e.name === name)) out.push({ name, why });
  };
  add(s.model.apiKeyEnv, `API key for ${s.model.model || "the primary model"}`);
  for (const f of s.model.fallbacks) add(f.apiKeyEnv, `API key for fallback ${f.model || ""}`.trim());
  if (s.server.authMode === "bearer") add(s.server.apiKeyEnv, "comma-separated keys clients may use");
  return out;
}

function ErrorList({ errors }: { errors: string[] }) {
  const { goTo, catalog } = useEditor();
  return (
    <ul className="list-disc space-y-1 pl-5">
      {errors.map((e) => {
        const step = stepOfError(e);
        const title = catalog.components.find((c) => c.id === step)?.title;
        return (
          <li key={e}>
            <code className="font-mono text-xs">{e}</code>{" "}
            {title ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => goTo(step)}>
                Fix in {title}
                <ArrowRightIcon data-icon="inline-end" />
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const readJSON = async (res: Response) => res.json().catch(() => null);
const messageOf = (j: { error?: string | { message?: string }; message?: string } | null, res: Response) =>
  (typeof j?.error === "string" ? j.error : j?.error?.message) || j?.message || `HTTP ${res.status} ${res.statusText}`;

// ------------------------------------------------------------------ test

export function TestStep() {
  const { spec } = useEditor();
  const { info, infoError, preview, setPreview, apiKey, setApiKey, testStart, setTestStart, lifetime } = useShip();
  const { starting, errors, error, startedAt } = testStart;
  const elapsed = useElapsed(starting, startedAt);
  const envs = envVarsUsed(spec);
  const stale = preview?.baseUrl && preview.snapshot !== JSON.stringify(spec);

  async function start() {
    if (starting) return;
    setTestStart(() => ({ starting: true, startedAt: Date.now(), errors: [], error: "" }));
    const setErrors = (e: string[]) => setTestStart((t) => ({ ...t, errors: e }));
    const setError = (e: string) => setTestStart((t) => ({ ...t, error: e }));
    // A cold start takes a few seconds; give up after two minutes.
    const timeout = AbortSignal.timeout(120_000);
    try {
      const res = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spec, apiKey: info?.public ? apiKey : undefined }),
        signal: AbortSignal.any([timeout, lifetime]),
      });
      const j = await readJSON(res);
      if (!res.ok || !j?.baseUrl) {
        if (Array.isArray(j?.errors) && j.errors.length) setErrors(j.errors);
        else setError(messageOf(j, res));
        setPreview(() => null);
      } else {
        setPreview(() => ({
          baseUrl: String(j.baseUrl).replace(/\/$/, ""),
          snapshot: JSON.stringify(spec),
          sessionMode: spec.sessions.mode,
          headerName: spec.sessions.headerName || "X-Session-Id",
          modelId: spec.server.modelId || spec.name,
          sessionId: newSession(),
          notes: Array.isArray(j.notes) ? j.notes : [],
          messages: [],
        }));
      }
    } catch (e) {
      const name = (e as Error).name;
      if (name === "TimeoutError") setError("The test instance took more than two minutes to start. Try again.");
      else if (name !== "AbortError") setError(`Network error: ${(e as Error).message}`);
    } finally {
      setTestStart((t) => ({ ...t, starting: false }));
    }
  }

  return (
    <>
      {info?.public ? (
        <Callout kind="info">
          <p>
            This test runs on a shared server. Paste your own model API key below: it stays in this browser tab&apos;s memory and on
            the server only while the test instance runs. It is never saved with the harness, and server environment variables are
            never read.
          </p>
          <p>
            For safety, test instances run in an isolated sandbox: shell commands and stdio MCP servers are disabled, and tools cannot
            reach private networks. They all work in the binary you download.
          </p>
        </Callout>
      ) : info ? (
        <Callout kind="info">
          The test instance runs on the server that serves test instances, so it uses that server&apos;s environment variables.{" "}
          {envs.length ? (
            <>
              Make sure{" "}
              {envs.map((e, i) => (
                <span key={e.name}>
                  {i ? ", " : ""}
                  <code>{e.name}</code>
                </span>
              ))}{" "}
              {envs.length === 1 ? "is" : "are"} set there.
            </>
          ) : (
            "This spec does not reference any API key env vars."
          )}
        </Callout>
      ) : null}
      {infoError ? <Callout kind="warn">{infoError}</Callout> : null}

      {info?.public ? (
        <Section>
          <Half>
            <TextField
              id="preview-api-key"
              type="password"
              label="Your model API key for this test"
              hint="Used for the main model and any fallbacks. Leave empty for keyless endpoints."
              autoComplete="off"
              spellCheck={false}
              placeholder={spec.model.provider === "anthropic" ? "sk-ant-…" : "sk-…"}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </Half>
        </Section>
      ) : null}

      <div className="flex flex-col gap-4 border bg-card p-4">
        <p className="flex items-center gap-2 text-sm">
          <span
            className={cn("size-2 flex-none border", preview?.baseUrl ? "border-foreground bg-foreground" : "border-muted-foreground")}
            aria-hidden="true"
          />
          {preview?.baseUrl ? (
            <span>
              Test instance running at <code className="font-mono text-xs">{preview.baseUrl}</code>
              {stale ? <strong> Spec changed since start: restart to apply.</strong> : null}
            </span>
          ) : (
            <span>No test instance running.</span>
          )}
        </p>
        <div>
          <Button type="button" disabled={starting || !info} onClick={start}>
            {preview?.baseUrl ? <ArrowClockwiseIcon data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
            {starting ? "Starting…" : preview?.baseUrl ? "Restart test instance" : "Start test instance"}
          </Button>
        </div>
        {starting ? (
          <p className="text-xs text-muted-foreground" role="status">
            {elapsed}s · starting a fresh instance
          </p>
        ) : null}
      </div>

      {errors.length || error ? (
        <Callout kind="danger">
          <strong>{errors.length ? "The spec has problems:" : "Could not start the test instance"}</strong>
          {error ? <code className="font-mono text-xs">{error}</code> : null}
          {errors.length ? <ErrorList errors={errors} /> : null}
        </Callout>
      ) : null}

      {preview?.baseUrl && preview.notes.length ? (
        <Callout kind="warn">
          <strong>Adjusted for the shared test server:</strong>
          <ul className="list-disc space-y-1 pl-5">
            {preview.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Callout>
      ) : null}

      {preview?.baseUrl ? <Chat /> : null}
    </>
  );
}

function Chat() {
  const { preview, setPreview, chatAbort: abortRef, chatBusy: busy, setChatBusy: setBusy } = useShip();
  const [input, setInput] = useState("");
  const [announce, setAnnounce] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const p = preview!;

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [p.messages]);

  // Update the last (assistant) message.
  const patchReply = (fn: (m: Message) => Message) =>
    setPreview((cur) => (cur ? { ...cur, messages: cur.messages.map((m, i) => (i === cur.messages.length - 1 ? fn(m) : m)) } : cur));

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    const history = [...p.messages.filter((m) => !m.error), { role: "user" as const, content: text }];
    setPreview((cur) =>
      cur ? { ...cur, messages: [...cur.messages, { role: "user", content: text }, { role: "assistant", content: "", activity: "", pending: true }] } : cur,
    );
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream", "X-Session-Id": p.sessionId };
    if (p.headerName.toLowerCase() !== "x-session-id") headers[p.headerName] = p.sessionId;
    const messages = p.sessionMode === "server" ? [{ role: "user", content: text }] : history.map(({ role, content }) => ({ role, content }));

    try {
      const res = await fetch(`${p.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: ctrl.signal,
        body: JSON.stringify({ model: p.modelId, messages, stream: true }),
      });
      const traceId = res.headers.get("X-Harness-Trace-Id") ?? "";
      patchReply((m) => ({ ...m, traceId }));
      if (!res.ok) throw new Error(messageOf(await readJSON(res), res));
      if ((res.headers.get("Content-Type") ?? "").includes("application/json")) {
        const j = await res.json();
        const msg = j.choices?.[0]?.message;
        patchReply((m) => ({ ...m, content: msg?.content ?? "", activity: msg?.reasoning_content ?? "", usage: j.usage ?? null }));
      } else {
        await readSSE(res, (chunk) => {
          if (chunk.error) throw new Error(chunk.error.message || String(chunk.error));
          const d = chunk.choices?.[0]?.delta ?? {};
          patchReply((m) => ({
            ...m,
            content: m.content + (d.content ?? ""),
            activity: (m.activity ?? "") + (d.reasoning_content ?? ""),
            usage: chunk.usage ?? m.usage,
          }));
        });
      }
      setAnnounce("Reply finished.");
    } catch (e) {
      const err = (e as Error).name === "AbortError" ? "Stopped." : (e as Error).message;
      patchReply((m) => ({ ...m, error: err }));
      setAnnounce(`Reply failed: ${err}`);
    } finally {
      patchReply((m) => ({ ...m, pending: false }));
      setBusy(false);
      abortRef.current = null;
    }
  }

  return (
    <div className="flex flex-col gap-4 border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Playground</h2>
          <p className="text-xs text-muted-foreground">
            model <code>{p.modelId}</code> · session <code>{p.sessionId.slice(0, 8)}</code>
            {p.sessionMode === "server" ? " · server sessions: only the newest message is sent" : " · stateless: full history is sent"}
          </p>
        </div>
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              abortRef.current?.abort();
              setPreview((cur) => (cur ? { ...cur, messages: [], sessionId: newSession() } : cur));
            }}
          >
            <ArrowClockwiseIcon data-icon="inline-start" />
            Reset conversation
          </Button>
        </div>
      </div>
      <p className="sr-only" role="status">
        {announce}
      </p>
      <div className="grid max-h-[32rem] content-start gap-4 overflow-y-auto border bg-background p-4" ref={log}>
        {p.messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">Say hello. Agent activity (plans, tool calls, compaction) appears above each answer.</p>
        ) : (
          p.messages.map((m, i) => <MessageView key={i} m={m} />)
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Textarea
          id="chat-message"
          rows={2}
          aria-label="Message"
          placeholder="Message your agent…  (Enter to send, Shift+Enter for a new line)"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <Button type="button" onClick={() => (busy ? abortRef.current?.abort() : void send())}>
          {busy ? <StopIcon data-icon="inline-start" /> : <PaperPlaneRightIcon data-icon="inline-start" />}
          {busy ? "Stop" : "Send"}
        </Button>
      </div>
    </div>
  );
}

const BUBBLE = "grid max-w-[92%] gap-2 px-4 py-3 text-sm";

function MessageView({ m }: { m: Message }) {
  if (m.role === "user") return <div className={cn(BUBBLE, "justify-self-end bg-foreground whitespace-pre-wrap text-background")}>{m.content}</div>;
  const lines = (m.activity ?? "").split("\n").filter(Boolean).length;
  return (
    <div className={cn(BUBBLE, "justify-self-start border bg-card")}>
      {m.activity ? <Activity text={m.activity} lines={lines} open={Boolean(m.pending && !m.content)} /> : null}
      {m.content || m.pending || !m.error ? (
        <div className="flex flex-col gap-2">
          <Markdown text={m.content} />
          {!m.content && m.pending ? <Busy>Waiting for response</Busy> : null}
        </div>
      ) : null}
      {m.error ? <code className="font-mono text-xs">{m.error}</code> : null}
      {m.traceId || m.usage ? (
        <p className="text-xs text-muted-foreground">
          {m.traceId ? `trace ${m.traceId}` : ""}
          {m.traceId && m.usage ? "  ·  " : ""}
          {m.usage ? `${m.usage.prompt_tokens ?? "?"} in / ${m.usage.completion_tokens ?? "?"} out tokens` : ""}
        </p>
      ) : null}
    </div>
  );
}

/** A collapsible section that opens or closes again whenever `open`
 *  changes (while a reply streams, a new run finishes), and otherwise
 *  follows the user's clicks. */
function useFollowOpen(open: boolean, id: string) {
  const [value, setValue] = useState(open ? id : "");
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    setValue(open ? id : "");
  }
  return [value, setValue] as const;
}

/** The agent's activity (plans, tool calls) above a reply, collapsible. */
function Activity({ text, lines, open }: { text: string; lines: number; open: boolean }) {
  const [value, setValue] = useFollowOpen(open, "activity");
  return (
    <Accordion type="single" collapsible value={value} onValueChange={setValue}>
      <AccordionItem value="activity" className="border-b">
        <AccordionTrigger>
          <span>
            Agent activity <span className="font-normal text-muted-foreground"> {lines} lines</span>
          </span>
        </AccordionTrigger>
        <AccordionContent>
          <pre className="max-h-64 overflow-y-auto font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

type Chunk = { error?: { message?: string }; choices?: { delta?: { content?: string; reasoning_content?: string } }[]; usage?: Message["usage"] };

async function readSSE(res: Response, onChunk: (c: Chunk) => void) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, "");
      buf = buf.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      if (data === "[DONE]") {
        await reader.cancel().catch(() => undefined);
        return;
      }
      let chunk: Chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      onChunk(chunk);
    }
  }
}

/**
 * Minimal markdown for model replies: fenced code, inline code, bold,
 * italics, headings as bold, paragraphs and line breaks. Built as React
 * elements, so model output never reaches the page as HTML.
 */
function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const re = /```([\w+-]*)[^\n]*\n?([\s\S]*?)(?:```|$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  const paragraphs = (t: string) => {
    for (const para of t.split(/\n{2,}/)) {
      if (para.trim()) out.push(<p key={k++}>{inline(para.replace(/^\n+|\n+$/g, ""))}</p>);
    }
  };
  while ((m = re.exec(text)) !== null) {
    if (m.index === re.lastIndex) {
      re.lastIndex++;
      continue;
    }
    paragraphs(text.slice(last, m.index));
    out.push(<CodeBlock key={k++} text={m[2].replace(/\n$/, "")} label="Code" />);
    last = re.lastIndex;
  }
  paragraphs(text.slice(last));
  return <>{out}</>;
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Tokens: `code`, **bold**, *italic*, line breaks; headings render as bold lines.
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\n|^#{1,6}\s+[^\n]*)/gm;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t === "\n") out.push(<br key={k++} />);
    else if (t.startsWith("`")) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("#")) out.push(<strong key={k++}>{t.replace(/^#{1,6}\s+/, "")}</strong>);
    else out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

// ------------------------------------------------------------------ build

const OS_FAMILIES = [
  { id: "macos", title: "macOS", desc: "MacBook, iMac, Mac mini. Apple Silicon or Intel." },
  { id: "linux", title: "Ubuntu / Linux", desc: "Ubuntu, Debian, Fedora and other distributions, desktops and servers." },
  { id: "windows", title: "Windows", desc: "Windows 10 and 11, run from PowerShell." },
];
const familyOf = (t: Target) => t.family || (t.os === "darwin" ? "macos" : t.os);

function guessTarget(info: BuilderInfo): string {
  if (!info.public && info.hostTarget?.os) return `${info.hostTarget.os}/${info.hostTarget.arch}`;
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/Mac/.test(ua)) return "darwin/arm64";
  if (/Win/.test(ua)) return "windows/amd64";
  return "linux/amd64";
}

const defaultBinaryName = (s: Spec, t: Target) => `${s.name || "agent"}-${t.os}-${t.arch}${t.os === "windows" ? ".exe" : ""}`;

export function BuildStep() {
  const { spec, errors, harnessId, saved, validationDown, status: saveStatus } = useEditor();
  const { info, infoError, target, setTarget, docker, setDocker, build: b, setBuild, lifetime } = useShip();
  const { busy, error: buildError, errors: buildErrors, result } = b;
  const elapsed = useElapsed(busy, b.startedAt);
  const setResult = (r: BuildResultView | null) => setBuild((x) => ({ ...x, result: r }));

  if (!info) return infoError ? <Callout kind="warn">{infoError} Builds need it.</Callout> : <Busy>Loading build targets…</Busy>;

  const key = target || guessTarget(info);
  const [os, arch] = key.split("/");
  const t = info.targets.find((x) => x.os === os && x.arch === arch) ?? info.targets[0];
  const isHost = (x: Target) => !info.public && info.hostTarget?.os === x.os && info.hostTarget?.arch === x.arch;
  const families = OS_FAMILIES.filter((f) => info.targets.some((x) => familyOf(x) === f.id));
  const blocked = !validationDown && (errors == null || errors.length > 0);

  // Builds go through the API: signed, recorded in the harness's build
  // history, audited, and counted toward the org's download quota. They use
  // the saved draft, so wait for autosave first.
  async function build() {
    if (busy) return;
    setBuild(() => ({ busy: true, startedAt: Date.now(), error: "", errors: [], result: null }));
    try {
      const res = await untilBuilt(() => buildDraft(harnessId, `${t.os}/${t.arch}`, docker), lifetime);
      if (lifetime.aborted) return;
      if (!res.ok) {
        if (res.problems?.length) setBuild((x) => ({ ...x, errors: res.problems ?? [] }));
        throw new Error(res.error);
      }
      const a = document.createElement("a");
      a.href = res.link.downloadUrl;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setResult({ filename: res.link.build.filename, size: res.link.build.size, label: t.label, os: t.os, docker });
    } catch (e) {
      setBuild((x) => ({ ...x, error: (e as Error).message }));
    } finally {
      setBuild((x) => ({ ...x, busy: false }));
    }
  }

  return (
    <>
      <Section title="Pre-flight check">
        <Wide>
          {validationDown ? (
            <Callout kind="warn">The spec checker isn&apos;t reachable right now, so this build isn&apos;t pre-checked. The build checks the spec again and reports any problems.</Callout>
          ) : errors == null ? (
            <Busy>Checking spec…</Busy>
          ) : errors.length === 0 ? (
            <p role="status" className="flex items-center gap-2 text-sm">
              <CheckCircleIcon className="size-4 shrink-0" weight="fill" aria-hidden="true" />
              All checks passed. Ready to build.
            </p>
          ) : (
            <Callout kind="danger">
              <strong>
                {errors.length} problem{errors.length === 1 ? "" : "s"} to fix before building
              </strong>
              <ErrorList errors={errors} />
            </Callout>
          )}
        </Wide>
      </Section>

      <Section title="Compile">
        <RadioTiles
          name="target-os"
          label="Operating system"
          value={familyOf(t)}
          options={families.map((f) => ({ value: f.id, title: f.title, desc: f.desc }))}
          onChange={(id) => {
            const opts = info.targets.filter((x) => familyOf(x) === id);
            const pick = opts.find(isHost) ?? opts[0];
            setTarget(`${pick.os}/${pick.arch}`);
            setResult(null);
          }}
        />
        <Half>
          <div className="flex flex-col gap-2">
            <Label htmlFor="target-select">Processor</Label>
            <NativeSelect
              id="target-select"
              className="w-full"
              aria-describedby="target-select-help"
              value={`${t.os}/${t.arch}`}
              onChange={(e) => {
                setTarget(e.target.value);
                setResult(null);
              }}
            >
              {info.targets
                .filter((x) => familyOf(x) === familyOf(t))
                .map((x) => (
                  <NativeSelectOption key={`${x.os}/${x.arch}`} value={`${x.os}/${x.arch}`}>
                    {(x.archLabel || x.label) + (isHost(x) ? "  (this machine)" : "")}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
            <Help id="target-select-help">Cross-compiled with Go. No runtime dependencies on the target.</Help>
          </div>
        </Half>
        <Half>
          <div className="flex flex-col gap-2">
            <span className="text-xs leading-none">What gets built</span>
            <p className="text-sm">
              {docker ? (
                <>
                  A zip: the <code>{t.label}</code> binary, Linux builds for the container, a Dockerfile, docker-compose.yml and a README.
                </>
              ) : (
                <>
                  A single executable with this spec embedded. It serves <code>/v1/chat/completions</code> as <code>{spec.server.modelId}</code>.
                </>
              )}
            </p>
          </div>
        </Half>
        <Wide>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Switch
                id="include-docker"
                checked={docker}
                aria-describedby="include-docker-help"
                onCheckedChange={(on) => {
                  setDocker(on);
                  setResult(null);
                }}
              />
              <Label htmlFor="include-docker">Include a Dockerfile</Label>
            </div>
            <Help id="include-docker-help">
              Downloads a .zip with the binary, a Dockerfile and docker-compose.yml. Containers run Linux on every host, so the zip also carries
              Linux builds for x86-64 and ARM64 and Docker picks the right one.
            </Help>
          </div>
        </Wide>
        <Wide>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <div>
                <Button type="button" disabled={busy || blocked || !saved} onClick={build}>
                  <DownloadSimpleIcon data-icon="inline-start" />
                  {busy ? "Building…" : docker ? `Build ${t.label} + Docker` : `Build for ${t.label}`}
                </Button>
              </div>
              {busy ? <p className="text-xs text-muted-foreground">{elapsed}s elapsed</p> : null}
              {!saved && !busy ? (
                <p className="text-xs text-muted-foreground">
                  {saveStatus === "error"
                    ? "The draft isn't saved. Fix the save error at the top first."
                    : saveStatus === "conflict"
                      ? "Someone else saved a newer draft. Resolve that at the top first."
                      : "Saving the draft first…"}
                </p>
              ) : null}
            </div>
            {busy ? (
              <div className="flex flex-col gap-2">
                <IndeterminateBar label="Building binary" />
                <p className="text-xs text-muted-foreground">
                  {docker
                    ? "Compiling three binaries (yours plus two Linux builds for the container). This usually takes 5–40 seconds."
                    : "Compiling the runtime with your spec. This usually takes 5–30 seconds."}
                </p>
              </div>
            ) : null}
            {buildError ? (
              <Callout kind="danger">
                <strong>Build failed</strong>
                {buildErrors.length ? <ErrorList errors={buildErrors} /> : <pre className="max-h-64 overflow-y-auto font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{buildError}</pre>}
              </Callout>
            ) : null}
            {result ? (
              <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
                <CheckCircleIcon className="size-4 shrink-0" weight="fill" aria-hidden="true" />
                <span>
                  Downloaded <code className="font-mono text-xs">{result.filename}</code> · {(result.size / 1024 / 1024).toFixed(1)} MB · {result.label}
                </span>
              </p>
            ) : null}
          </div>
        </Wide>
      </Section>

      <HowToRun t={t} docker={docker} file={result && result.os === t.os && !result.docker ? result.filename : defaultBinaryName(spec, t)} open={Boolean(result)} />
    </>
  );
}

function HowToRun({ t, docker, file, open }: { t: Target; docker: boolean; file: string; open: boolean }) {
  const { spec: s } = useEditor();
  const [value, setValue] = useFollowOpen(open, "how-to-run");
  const win = t.os === "windows";
  const host = s.server.host === "0.0.0.0" || !s.server.host ? "127.0.0.1" : s.server.host;
  const base = `http://${host}:${s.server.port}/v1`;
  const envs = envVarsUsed(s);
  const bearer = s.server.authMode === "bearer";
  const serverSess = s.sessions.mode === "server";
  const sessHeader = s.sessions.headerName || "X-Session-Id";

  const shell = win
    ? [
        "# PowerShell",
        `Unblock-File .\\${file}   # if Windows SmartScreen blocks it`,
        ...envs.map((e) => `$env:${e.name} = "<${e.why}>"`),
        `.\\${file}`,
        "",
        "# flags",
        `.\\${file} --port 9000 --host 0.0.0.0   # override listen address`,
        `.\\${file} --print-spec                 # print the embedded spec`,
      ].join("\n")
    : [
        `chmod +x ./${file}`,
        ...(t.os === "darwin" ? [`xattr -d com.apple.quarantine ./${file}   # only if macOS Gatekeeper blocks it`] : []),
        ...envs.map((e) => `export ${e.name}="<${e.why}>"`),
        `./${file}`,
        "",
        "# flags",
        `./${file} --port 9000 --host 0.0.0.0   # override listen address`,
        `./${file} --print-spec                 # print the embedded spec`,
      ].join("\n");

  const body = JSON.stringify({ model: s.server.modelId, messages: [{ role: "user", content: "Hello! What can you do?" }] });
  const curlLines = [
    `curl ${base}/chat/completions`,
    `  -H "Content-Type: application/json"`,
    bearer ? (win ? `  -H "Authorization: Bearer $env:${s.server.apiKeyEnv}"` : `  -H "Authorization: Bearer $${s.server.apiKeyEnv}"`) : null,
    serverSess ? `  -H "${sessHeader}: demo-1"` : null,
    win ? `  -d '${body.replace(/"/g, '\\"')}'` : `  -d '${body}'`,
  ].filter(Boolean) as string[];
  const curl = win ? curlLines.join(" `\n").replace(/^curl/, "curl.exe") : curlLines.join(" \\\n");

  const py = [
    "from openai import OpenAI",
    ...(bearer ? ["import os"] : []),
    "",
    "client = OpenAI(",
    `    base_url="${base}",`,
    bearer ? `    api_key=os.environ["${s.server.apiKeyEnv}"].split(",")[0],` : '    api_key="not-needed",  # auth mode is none',
    ")",
    "",
    "resp = client.chat.completions.create(",
    `    model="${s.server.modelId}",`,
    '    messages=[{"role": "user", "content": "Hello! What can you do?"}],',
    ...(serverSess ? [`    extra_headers={"${sessHeader}": "demo-1"},`] : []),
    ")",
    "print(resp.choices[0].message.content)",
  ].join("\n");

  const zip = `${s.name}-${t.os}-${t.arch}-docker.zip`;
  const img = (s.name || "agent").toLowerCase();
  const compose = [
    ...(win ? [`Expand-Archive .\\${zip} -DestinationPath .`, `cd .\\${s.name}`] : [`unzip ${zip}`, `cd ${s.name}`]),
    ...envs.map((e) => (win ? `$env:${e.name} = "<${e.why}>"` : `export ${e.name}="<${e.why}>"`)),
    "docker compose up --build",
  ].join("\n");
  const plain = [
    `docker build -t ${img} .`,
    `docker run --rm -p ${s.server.port}:${s.server.port}${envs.map((e) => " -e " + e.name).join("")} -v ${img}-data:/data ${img}`,
  ].join("\n");

  return (
    <div className="border bg-card px-4">
      <Accordion type="single" collapsible value={value} onValueChange={setValue}>
        <AccordionItem value="how-to-run">
          <AccordionTrigger className="py-4">
            <span className="text-sm font-semibold">
              How to run <span className="text-xs font-normal text-muted-foreground"> · {t.label}</span>
            </span>
          </AccordionTrigger>
          <AccordionContent className="flex flex-col gap-6 pb-4 text-sm">
            {envs.length ? (
              <div className="flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">Environment variables this binary reads</p>
                <ul className="list-disc space-y-1 pl-5">
                  {envs.map((e) => (
                    <li key={e.name}>
                      <code>{e.name}</code> {e.why}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <h3 className="text-sm font-semibold">1. Start the server</h3>
            <CodeBlock text={shell} lang={win ? "powershell" : "shell"} />
            <h3 className="text-sm font-semibold">2. Call it with curl</h3>
            <CodeBlock text={curl} lang={win ? "powershell" : "shell"} />
            <h3 className="text-sm font-semibold">3. Or with the OpenAI Python SDK</h3>
            <CodeBlock text={py} lang="python" />
            {docker ? (
              <>
                <h3 className="text-sm font-semibold">4. Or run it in Docker</h3>
                <Help>
                  Works with Docker Desktop and Docker Engine. Secrets are passed in at run time and never baked into the image. Memory and sessions
                  persist in the <code>{img}-data</code> volume.
                </Help>
                <CodeBlock text={compose} lang={win ? "powershell" : "shell"} />
                <Help>Without Compose:</Help>
                <CodeBlock text={plain} lang="shell" />
              </>
            ) : null}
            <Help>
              Any OpenAI-compatible client works: set the base URL to <code>{base}</code> and the model to <code>{s.server.modelId}</code>.
            </Help>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}

/** Progress with no known end: a thin pulsing bar. */
function IndeterminateBar({ label }: { label: string }) {
  return <div role="progressbar" aria-label={label} className="h-1 w-full animate-pulse bg-foreground" />;
}
