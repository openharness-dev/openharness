"use client";
import { Button } from "@/components/ui/button";
import { TextLink } from "@/components/page";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";

export function ResetForm({ token }: { token: string }) {
  const { pending, error, done, run } = useAction({ clearAfter: 0 });
  if (done) {
    return (
      <>
        <Alert kind="ok">{done}</Alert>
        <p>
          <TextLink href="/sign-in">Sign in</TextLink>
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
      <div className="flex flex-col gap-6">
        <Alert>{error}</Alert>
        <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} hint="At least 12 characters." />
        <Field label="Confirm" name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Saving…" : "Change password"}
        </Button>
      </div>
    </form>
  );
}
