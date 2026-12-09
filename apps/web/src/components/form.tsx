"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { EyeIcon, EyeSlashIcon, InfoIcon, WarningIcon, CheckCircleIcon } from "@phosphor-icons/react/ssr";
import { Alert as UiAlert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";

/** A message in the page: errors announce themselves, others are status. */
export function Alert({ kind = "error", children }: { kind?: "error" | "ok" | "info"; children: ReactNode }) {
  if (!children) return null;
  const Icon = kind === "error" ? WarningIcon : kind === "ok" ? CheckCircleIcon : InfoIcon;
  return (
    <UiAlert role={kind === "error" ? "alert" : "status"} className={kind === "error" ? "border-foreground" : undefined}>
      <Icon />
      <AlertDescription className="text-foreground">{children}</AlertDescription>
    </UiAlert>
  );
}

type FieldProps = { label: ReactNode; hint?: ReactNode; invalidText?: ReactNode } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "size"
>;

/** A labelled text input (a password input gets a show/hide button), with
 *  helper text or an error under it. Takes the usual input props. */
export function Field({ label, hint, invalidText, id, type, className, ...input }: FieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  const [shown, setShown] = useState(false);
  const noteId = `${fieldId}-note`;
  const note = invalidText ?? hint;
  const described = note ? { "aria-describedby": noteId } : {};
  return (
    <div className={className ? `flex flex-col gap-2 ${className}` : "flex flex-col gap-2"}>
      <Label htmlFor={fieldId}>{label}</Label>
      {type === "password" ? (
        <InputGroup>
          <InputGroupInput id={fieldId} type={shown ? "text" : "password"} aria-invalid={Boolean(invalidText) || undefined} {...described} {...input} />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label={shown ? "Hide password" : "Show password"}
              title={shown ? "Hide password" : "Show password"}
              onClick={() => setShown((v) => !v)}
            >
              {shown ? <EyeSlashIcon /> : <EyeIcon />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      ) : (
        <Input id={fieldId} type={type} aria-invalid={Boolean(invalidText) || undefined} {...described} {...input} />
      )}
      {note ? (
        <p id={noteId} className={invalidText ? "text-xs font-medium text-foreground" : "text-xs text-muted-foreground"}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** Return this from a useAction callback after starting a full-page
 *  navigation (window.location.assign): the button stays pending until the
 *  new page replaces this one, instead of flicking back to enabled. */
export const NAVIGATING = Symbol("navigating");

/**
 * Runs an async action with pending, error and success state. The action
 * returns an error message, nothing on success, or NAVIGATING. A second run
 * while one is in flight is ignored (no double submits), state is not set
 * after unmount, and a success message clears itself after a few seconds
 * (pass { clearAfter: 0 } to keep one that the user must act on).
 */
export function useAction({ clearAfter = 6000 }: { clearAfter?: number } = {}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const inflight = useRef(false);
  const mounted = useRef(true);
  const doneTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(doneTimer.current);
    };
  }, []);

  async function run(fn: () => Promise<string | void | undefined | typeof NAVIGATING>, success?: string) {
    if (inflight.current) return;
    inflight.current = true;
    setPending(true);
    setError(undefined);
    setDone(undefined);
    clearTimeout(doneTimer.current);
    let navigating = false;
    try {
      const res = await fn();
      if (!mounted.current) return;
      if (res === NAVIGATING) navigating = true;
      else if (res) setError(res);
      else if (success) {
        setDone(success);
        if (clearAfter > 0) doneTimer.current = setTimeout(() => mounted.current && setDone(undefined), clearAfter);
      }
    } catch {
      if (mounted.current) setError("Something went wrong. Try again.");
    } finally {
      if (!navigating) {
        inflight.current = false;
        if (mounted.current) setPending(false);
      }
    }
  }
  return { pending, error, done, run, setError };
}

type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** The user must type this exactly to enable the confirm button. */
  typeToConfirm?: string;
};

/**
 * An in-page confirmation dialog (replaces window.confirm/prompt, which are
 * unstyled, block the tab and can be suppressed). Render `dialog` once and
 * `await confirm({...})` where you need a yes.
 */
export function useConfirm() {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [typed, setTyped] = useState("");
  const resolver = useRef<(ok: boolean) => void>(undefined);
  const typeId = useId();

  function close(ok: boolean) {
    setOpts(null);
    setTyped("");
    resolver.current?.(ok);
    resolver.current = undefined;
  }

  function confirm(o: ConfirmOptions): Promise<boolean> {
    resolver.current?.(false);
    setOpts(o);
    setTyped("");
    return new Promise((resolve) => (resolver.current = resolve));
  }

  const blocked = Boolean(opts?.typeToConfirm) && typed !== opts?.typeToConfirm;
  const dialog = (
    <AlertDialog open={Boolean(opts)} onOpenChange={(open) => !open && close(false)}>
      {opts ? (
        <AlertDialogContent>
          <form
            className="contents"
            onSubmit={(e) => {
              e.preventDefault();
              if (!blocked) close(true);
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>{opts.title}</AlertDialogTitle>
              {opts.body ? <AlertDialogDescription asChild><div className="text-sm">{opts.body}</div></AlertDialogDescription> : null}
            </AlertDialogHeader>
            {opts.typeToConfirm ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={typeId}>
                  <span>
                    Type <strong className="font-mono">{opts.typeToConfirm}</strong> to confirm
                  </span>
                </Label>
                <Input id={typeId} autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
              </div>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
              <AlertDialogAction
                type="submit"
                disabled={blocked}
                onClick={(e) => {
                  // Radix would close the dialog as a cancel; resolve as a yes instead.
                  e.preventDefault();
                  if (!blocked) close(true);
                }}
              >
                {opts.confirmLabel}
              </AlertDialogAction>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
  return { confirm, dialog };
}

/** Copies text and reports whether it worked (the clipboard can refuse). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
