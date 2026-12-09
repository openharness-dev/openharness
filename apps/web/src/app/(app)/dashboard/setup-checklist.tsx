"use client";
import NextLink from "next/link";
import { Checkbox, Link, Stack } from "@carbon/react";

/** The setup steps as read-only Carbon checkboxes; open steps link to where
 *  they're done. */
export function SetupChecklist({ steps }: { steps: { done: boolean; label: string; href: string }[] }) {
  return (
    <Stack as="ol" gap={3}>
      {steps.map((s) => (
        <li key={s.label}>
          <Checkbox
            id={`setup-${s.href}-${s.label}`.replace(/\W+/g, "-")}
            readOnly
            checked={s.done}
            labelText={
              s.done ? (
                <>
                  {s.label}
                  <span className="cds--visually-hidden"> (done)</span>
                </>
              ) : (
                <Link as={NextLink} href={s.href}>
                  {s.label}
                </Link>
              )
            }
          />
        </li>
      ))}
    </Stack>
  );
}
