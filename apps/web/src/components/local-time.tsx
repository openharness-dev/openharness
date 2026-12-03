"use client";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * A timestamp in the viewer's own locale and timezone. The server (and the
 * first client render) print a fixed UTC form so hydration matches; the
 * browser then swaps in the local one.
 */
export function LocalTime({ iso, dateOnly = false }: { iso: string; dateOnly?: boolean }) {
  const isClient = useSyncExternalStore(subscribe, () => true, () => false);
  const d = new Date(iso);
  const text = isClient
    ? dateOnly
      ? d.toLocaleDateString()
      : d.toLocaleString()
    : dateOnly
      ? iso.slice(0, 10)
      : `${iso.slice(0, 16).replace("T", " ")} UTC`;
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {text}
    </time>
  );
}
