"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { InlineNotification, Modal, PasswordInput, TextInput } from "@carbon/react";

/** A Carbon inline notification (low contrast, no close button). */
export function Alert({ kind = "error", children }: { kind?: "error" | "ok" | "info"; children: ReactNode }) {
  if (!children) return null;
  return (
    <InlineNotification
      kind={kind === "ok" ? "success" : kind}
      lowContrast
      hideCloseButton
      role={kind === "error" ? "alert" : "status"}
      className="oh-notification"
    >
      {children}
    </InlineNotification>
  );
}

type FieldProps = { label: string; hint?: ReactNode; invalidText?: ReactNode } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "size"
>;

/** A Carbon text input (or password input, with show/hide) with its label
 *  and helper text. Takes the usual input props. */
export function Field({ label, hint, invalidText, id, type, ...input }: FieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  if (type === "password") {
    return (
      <PasswordInput
        {...(input as Omit<React.ComponentProps<typeof PasswordInput>, "id" | "labelText">)}
        id={fieldId}
        labelText={label}
        helperText={hint}
        invalid={Boolean(invalidText)}
        invalidText={invalidText}
      />
    );
  }
  return (
    <TextInput
      {...(input as Omit<React.ComponentProps<typeof TextInput>, "id" | "labelText">)}
      id={fieldId}
      type={type}
      labelText={label}
      helperText={hint}
      invalid={Boolean(invalidText)}
      invalidText={invalidText}
    />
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
  const dialog = opts ? (
    <Modal
      open
      danger={opts.danger}
      size="sm"
      modalHeading={opts.title}
      primaryButtonText={opts.confirmLabel}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={blocked}
      onRequestSubmit={() => {
        if (!blocked) close(true);
      }}
      onRequestClose={() => close(false)}
      onSecondarySubmit={() => close(false)}
      className="oh-modal"
    >
      {opts.body ? <div className="confirm-body">{opts.body}</div> : null}
      {opts.typeToConfirm ? (
        <TextInput
          id={typeId}
          data-modal-primary-focus
          autoComplete="off"
          spellCheck={false}
          labelText={
            <>
              Type <strong className="mono">{opts.typeToConfirm}</strong> to confirm
            </>
          }
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      ) : null}
    </Modal>
  ) : null;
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
