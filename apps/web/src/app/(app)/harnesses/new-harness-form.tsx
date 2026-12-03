"use client";
import { useActionState } from "react";
import { Alert, Field } from "@/components/form";
import { PRESETS } from "@/lib/harness-types";
import { createHarness } from "./actions";

export function NewHarnessForm() {
  const [state, action, pending] = useActionState(createHarness, undefined);
  return (
    <section className="card section">
      <h2>New harness</h2>
      <form className="form" action={action}>
        <Alert>{state?.error}</Alert>
        <div className="form-row">
          <Field label="Name" name="name" required maxLength={64} placeholder="Support agent" />
          <label className="field">
            <span>Start from</span>
            <select name="preset" defaultValue="">
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" disabled={pending}>
            {pending ? "Creating…" : "Create"}
          </button>
        </div>
      </form>
    </section>
  );
}
