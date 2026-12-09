"use client";
// The way server components use @carbon/react. The package has no "use
// client" boundary of its own that server components can rely on (it calls
// createContext as it loads), so server components import Carbon from here:
// each re-export below becomes a client reference they can render with
// serializable props. Client components may import @carbon/react directly.
import Link from "next/link";
import { Button, Tag, type ButtonProps } from "@carbon/react";
import type { ReactNode } from "react";

export {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  CodeSnippet,
  ProgressBar,
  Select,
  SelectItem,
  SkeletonPlaceholder,
  SkeletonText,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
} from "@carbon/react";

type Kind = "primary" | "secondary" | "tertiary" | "ghost" | "danger" | "danger--tertiary" | "danger--ghost";

/** A Carbon button that navigates with Next's client-side Link. */
export function LinkButton({
  href,
  kind = "primary",
  size,
  className,
  children,
  ...rest
}: {
  href: string;
  kind?: Kind;
  size?: "sm" | "md" | "lg";
  className?: string;
  children: ReactNode;
} & Omit<ButtonProps<typeof Link>, "as" | "href" | "kind" | "size" | "children" | "className">) {
  return (
    <Button as={Link} href={href} kind={kind} size={size} className={className} {...rest}>
      {children}
    </Button>
  );
}

const TAG_TYPE = { ok: "high-contrast", bad: "red", muted: "gray" } as const;

/** A status tag in the app's three tones (the old .pill ok / bad / muted). */
export function StatusTag({ tone, children }: { tone: string; children: ReactNode }) {
  const type = TAG_TYPE[tone as keyof typeof TAG_TYPE] ?? "gray";
  return (
    <Tag as="span" type={type} size="sm">
      {children}
    </Tag>
  );
}
