"use client";
import Link from "next/link";
import { Button } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";

export function ResetForm({ token }: { token: string }) {
  const { pending, error, done, run } = useAction({ clearAfter: 0 });
  if (done) {
    return (
      <>
        <Alert kind="ok">{done}</Alert>
        <p className="auth-alt">
          <Link href="/sign-in">Sign in</Link>
        </p>
      </>
    );
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const newPassword = String(f.get("password"));
        if (newPassword !== String(f.get("confirm"))) {
          run(async () => "The passwords don't match.");
          return;
        }
        run(async () => {
          const { error } = await authClient.resetPassword({ newPassword, token });
          if (error) return errorMessage(error);
        }, "Password changed. Sign in with your new password.");
      }}
    >
      <Alert>{error}</Alert>
      <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} hint="At least 12 characters." />
      <Field label="Confirm" name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      <Button type="submit" className="block" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}
