"use client";
import NextLink from "next/link";
import { Button, Link, Stack } from "@carbon/react";
import { FullWidth } from "../full-width";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";

export function ResetForm({ token }: { token: string }) {
  const { pending, error, done, run } = useAction({ clearAfter: 0 });
  if (done) {
    return (
      <>
        <Alert kind="ok">{done}</Alert>
        <p className="cds--type-body-long-01">
          <Link as={NextLink} href="/sign-in" inline>
            Sign in
          </Link>
        </p>
      </>
    );
  }
  return (
    <form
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
      <Stack gap={6}>
        <Alert>{error}</Alert>
        <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} hint="At least 12 characters." />
        <Field label="Confirm" name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
        <FullWidth>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Change password"}
          </Button>
        </FullWidth>
      </Stack>
    </form>
  );
}
