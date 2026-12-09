"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";

export function ProfileSection({ name }: { name: string }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  return (
    <section className="card section">
      <h2>Profile</h2>
      <form
        className="form-row"
        onSubmit={(e) => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get("name")).trim();
          run(async () => {
            const { error } = await authClient.updateUser({ name: value });
            if (error) return errorMessage(error);
            router.refresh();
          }, "Saved.");
        }}
      >
        <Field label="Name" name="name" defaultValue={name} required maxLength={80} autoComplete="name" />
        <Button type="submit" kind="tertiary" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </form>
      <div className="mt">
        <Alert>{error}</Alert>
        <Alert kind="ok">{done}</Alert>
      </div>
    </section>
  );
}

export function EmailSection({ email }: { email: string }) {
  const { pending, error, done, run } = useAction({ clearAfter: 0 });
  return (
    <section className="card section">
      <h2>Email</h2>
      <p>We send a confirmation link to {email} first; the change happens once it&apos;s approved.</p>
      <form
        className="form-row"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const newEmail = String(new FormData(form).get("email")).trim();
          run(async () => {
            const { error } = await authClient.changeEmail({ newEmail, callbackURL: "/settings/account" });
            if (error) return errorMessage(error);
            form.reset();
          }, `Check ${email} for a link to approve the change to ${newEmail}.`);
        }}
      >
        <Field label="New email" name="email" type="email" required autoComplete="email" />
        <Button type="submit" kind="tertiary" disabled={pending}>
          {pending ? "Sending…" : "Change email"}
        </Button>
      </form>
      <div className="mt">
        <Alert>{error}</Alert>
        <Alert kind="ok">{done}</Alert>
      </div>
    </section>
  );
}

export function PasswordSection({ hasPassword }: { hasPassword: boolean }) {
  const { pending, error, done, run } = useAction();
  if (!hasPassword) {
    return (
      <section className="card section">
        <h2>Password</h2>
        <p>
          You sign in with GitHub or Google. To add a password as well, use <Link href="/forgot-password">reset password</Link>{" "}
          with your email.
        </p>
      </section>
    );
  }
  return (
    <section className="card section">
      <h2>Password</h2>
      <p>Changing it signs you out on every other device.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          run(async () => {
            const { error } = await authClient.changePassword({
              currentPassword: String(f.get("current")),
              newPassword: String(f.get("new")),
              revokeOtherSessions: true,
            });
            if (error) return errorMessage(error);
            form.reset();
          }, "Password changed. Other devices were signed out.");
        }}
      >
        <Alert>{error}</Alert>
        <Alert kind="ok">{done}</Alert>
        <div className="form-row">
          <Field label="Current password" name="current" type="password" required autoComplete="current-password" />
          <Field label="New password" name="new" type="password" required minLength={12} maxLength={128} autoComplete="new-password" />
          <Button type="submit" kind="tertiary" disabled={pending}>
            {pending ? "Changing…" : "Change password"}
          </Button>
        </div>
      </form>
    </section>
  );
}
