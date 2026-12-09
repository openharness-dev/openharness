"use client";
import { useActionState, useState } from "react";
import { Button, Column, Grid, Select, SelectItem, Stack } from "@carbon/react";
import { Panel } from "@/components/carbon";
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
        <Stack gap={5}>
          <Alert>{state?.error}</Alert>
          <Grid narrow>
            <Column lg={6} md={4} sm={4}>
              <Field
                label="Name"
                name="name"
                required
                maxLength={64}
                placeholder="Support agent"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Column>
            <Column lg={6} md={4} sm={4}>
              <Select
                id="new-harness-preset"
                labelText="Start from"
                name="preset"
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
              >
                {PRESETS.map((p) => (
                  <SelectItem key={p.id} value={p.id} text={p.label} />
                ))}
              </Select>
            </Column>
          </Grid>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? "Creating…" : "Create"}
            </Button>
          </div>
        </Stack>
      </form>
    </Panel>
  );
}
