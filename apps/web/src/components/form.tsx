"use client";
import { useState, type ReactNode } from "react";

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

/**
 * Runs an async action with pending and error state. The action returns an
 * error message (or nothing on success).
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  async function run(fn: () => Promise<string | void | undefined>, success?: string) {
    setPending(true);
    setError(undefined);
    setDone(undefined);
    try {
      const err = await fn();
      if (err) setError(err);
      else if (success) setDone(success);
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setPending(false);
    }
  }
  return { pending, error, done, run, setError };
}
