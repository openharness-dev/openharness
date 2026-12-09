"use client";
// A command or value to copy: monospace text with a copy button. `inline`
// for a short value inside a sentence, otherwise a block (several lines
// keep their line breaks).
import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import { copyText } from "@/components/form";
import { cn } from "@/lib/utils";

export function CodeBlock({
  children,
  inline = false,
  copy = true,
  className,
  label = "Copy",
}: {
  children: string;
  inline?: boolean;
  /** Show the copy button (default true). */
  copy?: boolean;
  className?: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onCopy = async () => {
    if (await copyText(children)) {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }
  };
  const button = copy ? (
    <Button type="button" variant="ghost" size="icon-xs" onClick={onCopy} aria-label={copied ? "Copied" : label} title={copied ? "Copied" : label}>
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  ) : null;

  if (inline) {
    return (
      <span className={cn("inline-flex max-w-full items-center gap-1 border bg-muted px-1.5 align-middle font-mono text-xs", className)}>
        <code className="truncate">{children}</code>
        {button}
      </span>
    );
  }
  return (
    <div className={cn("flex items-start gap-2 border bg-muted p-3", className)}>
      <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre">
        <code>{children}</code>
      </pre>
      {button}
    </div>
  );
}
