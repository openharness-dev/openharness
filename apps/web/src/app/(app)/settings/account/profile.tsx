"use client";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { Button, Link, Stack } from "@carbon/react";
import { Panel } from "@/components/carbon";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";

export function ProfileSection({ name }: { name: string }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  return (
    <Panel title="Profile">
      <form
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
        <Stack gap={5}>
          <Field label="Name" name="name" defaultValue={name} required maxLength={80} autoComplete="name" />
          <div>
            <Button type="submit" kind="tertiary" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </Stack>
      </form>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
    </Panel>
  );
}

export function EmailSection({ email }: { email: string }) {
  const { pending, error, done, run } = useAction({ clearAfter: 0 });
  return (
    <Panel
      title="Email"
      description={<>We send a confirmation link to {email} first; the change happens once it&apos;s approved.</>}
    >
      <form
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
        <Stack gap={5}>
          <Field label="New email" name="email" type="email" required autoComplete="email" />
          <div>
            <Button type="submit" kind="tertiary" disabled={pending}>
              {pending ? "Sending…" : "Change email"}
            </Button>
          </div>
        </Stack>
      </form>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
    </Panel>
  );
}

export function PasswordSection({ hasPassword }: { hasPassword: boolean }) {
  const { pending, error, done, run } = useAction();
  if (!hasPassword) {
    return (
      <Panel
        title="Password"
        description={
          <>
            You sign in with GitHub or Google. To add a password as well, use{" "}
            <Link as={NextLink} href="/forgot-password" inline>
              reset password
            </Link>{" "}
            with your email.
          </>
        }
      />
    );
  }
  return (
    <Panel title="Password" description="Changing it signs you out on every other device.">
      <form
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
        <Stack gap={5}>
          <Alert>{error}</Alert>
          <Alert kind="ok">{done}</Alert>
          <Field label="Current password" name="current" type="password" required autoComplete="current-password" />
          <Field label="New password" name="new" type="password" required minLength={12} maxLength={128} autoComplete="new-password" />
          <div>
            <Button type="submit" kind="tertiary" disabled={pending}>
              {pending ? "Changing…" : "Change password"}
            </Button>
          </div>
        </Stack>
      </form>
    </Panel>
  );
}
