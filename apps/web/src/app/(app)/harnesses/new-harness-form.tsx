"use client";
import { useActionState, useState } from "react";
import { Button, Select, SelectItem } from "@carbon/react";
import { Alert, Field } from "@/components/form";
import { PRESETS } from "@/lib/harness-types";
import { createHarness } from "./actions";

export function NewHarnessForm() {
  const [state, action, pending] = useActionState(createHarness, undefined);
  // Controlled, so what you typed survives an error (React resets
  // uncontrolled fields after a form action).
  const [name, setName] = useState("");
  const [preset, setPreset] = useState("");
  return (
    <section className="card section">
      <h2>New harness</h2>
      <form className="form" action={action}>
        <Alert>{state?.error}</Alert>
        <div className="form-row">
          <Field
            label="Name"
            name="name"
            required
            maxLength={64}
            placeholder="Support agent"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Select id="new-harness-preset" labelText="Start from" name="preset" value={preset} onChange={(e) => setPreset(e.target.value)}>
            {PRESETS.map((p) => (
              <SelectItem key={p.id} value={p.id} text={p.label} />
            ))}
          </Select>
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create"}
          </Button>
        </div>
      </form>
    </section>
  );
}
