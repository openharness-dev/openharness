"use client";
import { useRouter } from "next/navigation";
import { ClickableTile, Stack } from "@carbon/react";
import { StatusTag } from "@/components/carbon";

/** One count on the overview: a Carbon clickable tile that navigates
 *  client-side (modified clicks still open a new tab as usual). */
export function StatTile({ href, label, value, note, bad }: { href: string; label: string; value?: number; note: string; bad?: boolean }) {
  const router = useRouter();
  return (
    <ClickableTile
      href={href}
      onClick={(e) => {
        if (!("button" in e) || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        router.push(href);
      }}
    >
      <Stack gap={3}>
        <span className="cds--type-label-01">{label}</span>
        <span className="cds--type-productive-heading-06">{value ?? "–"}</span>
        {bad ? (
          <span>
            <StatusTag tone="bad">{note}</StatusTag>
          </span>
        ) : (
          <span className="cds--type-helper-text-01">{note}</span>
        )}
      </Stack>
    </ClickableTile>
  );
}
