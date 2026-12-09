"use client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Panel } from "@/components/page";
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
    <Panel title="New harness">
      <form action={action}>
        <div className="flex flex-col gap-4">
          <Alert>{state?.error}</Alert>
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="Name"
              name="name"
              required
              maxLength={64}
              placeholder="Support agent"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="flex flex-col gap-2">
              <Label htmlFor="new-harness-preset">Start from</Label>
              <NativeSelect
                id="new-harness-preset"
                name="preset"
                className="w-full"
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
              >
                {PRESETS.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? "Creating…" : "Create"}
            </Button>
          </div>
        </div>
      </form>
    </Panel>
  );
}
