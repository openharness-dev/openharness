"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function Alert({ kind = "error", children }: { kind?: "error" | "ok" | "info"; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className={`alert ${kind === "info" ? "" : kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...input} />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

/** Return this from a useAction callback after starting a full-page
 *  navigation (window.location.assign): the button stays pending until the
 *  new page replaces this one, instead of flicking back to enabled. */
export const NAVIGATING = Symbol("navigating");

/**
 * Runs an async action with pending, error and success state. The action
 * returns an error message, nothing on success, or NAVIGATING. A second run
 * while one is in flight is ignored (no double submits), state is not set
 * after unmount, and a success message clears itself after a few seconds
 * (pass { clearAfter: 0 } to keep one that the user must act on).
 */
export function useAction({ clearAfter = 6000 }: { clearAfter?: number } = {}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const inflight = useRef(false);
  const mounted = useRef(true);
  const doneTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(doneTimer.current);
    };
  }, []);

  async function run(fn: () => Promise<string | void | undefined | typeof NAVIGATING>, success?: string) {
    if (inflight.current) return;
    inflight.current = true;
    setPending(true);
    setError(undefined);
    setDone(undefined);
    clearTimeout(doneTimer.current);
    let navigating = false;
    try {
      const res = await fn();
      if (!mounted.current) return;
      if (res === NAVIGATING) navigating = true;
      else if (res) setError(res);
      else if (success) {
        setDone(success);
        if (clearAfter > 0) doneTimer.current = setTimeout(() => mounted.current && setDone(undefined), clearAfter);
      }
    } catch {
      if (mounted.current) setError("Something went wrong. Try again.");
    } finally {
      if (!navigating) {
        inflight.current = false;
        if (mounted.current) setPending(false);
      }
    }
  }
  return { pending, error, done, run, setError };
}

type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** The user must type this exactly to enable the confirm button. */
  typeToConfirm?: string;
};

/**
 * An in-page confirmation dialog (replaces window.confirm/prompt, which are
 * unstyled, block the tab and can be suppressed). Render `dialog` once and
 * `await confirm({...})` where you need a yes.
 */
export function useConfirm() {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [typed, setTyped] = useState("");
  const resolver = useRef<(ok: boolean) => void>(undefined);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (opts && d && !d.open) d.showModal();
  }, [opts]);

  function close(ok: boolean) {
    ref.current?.close();
    setOpts(null);
    setTyped("");
    resolver.current?.(ok);
    resolver.current = undefined;
  }

  function confirm(o: ConfirmOptions): Promise<boolean> {
    resolver.current?.(false);
    setOpts(o);
    setTyped("");
    return new Promise((resolve) => (resolver.current = resolve));
  }

  const blocked = Boolean(opts?.typeToConfirm) && typed !== opts?.typeToConfirm;
  const dialog = opts ? (
    <dialog
      ref={ref}
      className="card confirm-dialog"
      aria-labelledby="confirm-title"
      onCancel={(e) => {
        e.preventDefault();
        close(false);
      }}
      onClick={(e) => e.target === e.currentTarget && close(false)}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) close(true);
        }}
      >
        <h2 id="confirm-title">{opts.title}</h2>
        {opts.body ? <div className="confirm-body">{opts.body}</div> : null}
        {opts.typeToConfirm ? (
          <label className="field">
            <span>
              Type <strong className="mono">{opts.typeToConfirm}</strong> to confirm
            </span>
            <input autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        ) : null}
        <div className="btn-row confirm-actions">
          <button type="button" className="btn secondary" onClick={() => close(false)} autoFocus={!opts.typeToConfirm}>
            Cancel
          </button>
          <button className={`btn${opts.danger ? " danger-solid" : ""}`} disabled={blocked}>
            {opts.confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  ) : null;
  return { confirm, dialog };
}

/** Copies text and reports whether it worked (the clipboard can refuse). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
