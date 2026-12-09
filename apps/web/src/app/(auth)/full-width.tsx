"use client";
// A Carbon fluid ButtonSet around one button: in the narrow auth column the
// button fills the width, as in Carbon's login pattern. Usable from server
// components (they can't import @carbon/react directly).
import { ButtonSet } from "@carbon/react";
import type { ReactNode } from "react";

export function FullWidth({ children }: { children: ReactNode }) {
  return <ButtonSet fluid>{children}</ButtonSet>;
}
