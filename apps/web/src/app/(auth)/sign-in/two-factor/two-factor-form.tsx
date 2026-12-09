"use client";
import NextLink from "next/link";
import { useState } from "react";
import { Button, Checkbox, Link, Stack } from "@carbon/react";
import { FullWidth } from "../../full-width";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, NAVIGATING, useAction } from "@/components/form";

export function TwoFactorForm() {
  const [backup, setBackup] = useState(false);
  const { pending, error, run } = useAction();
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const code = String(f.get("code")).replace(/\s+/g, "");
          const trustDevice = f.get("trust") === "on";
          run(async () => {
            const { error } = backup
              ? await authClient.twoFactor.verifyBackupCode({ code, trustDevice })
              : await authClient.twoFactor.verifyTotp({ code, trustDevice });
            if (error) return errorMessage(error);
            window.location.assign("/dashboard");
            return NAVIGATING;
          });
        }}
      >
        <Stack gap={6}>
          <Alert>{error}</Alert>
          {backup ? (
            <Field key="backup" label="Backup code" name="code" autoComplete="one-time-code" required />
          ) : (
            <Field
              key="totp"
              label="Code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              required
              autoFocus
            />
          )}
          <Checkbox id="trust" name="trust" labelText="Trust this device for 30 days" />
          <FullWidth>
            <Button type="submit" disabled={pending}>
              {pending ? "Checking…" : "Verify"}
            </Button>
          </FullWidth>
        </Stack>
      </form>
      <Stack gap={3}>
        <div>
          <Button type="button" kind="ghost" size="sm" onClick={() => setBackup(!backup)}>
            {backup ? "Use your authenticator app" : "Lost your device? Use a backup code"}
          </Button>
        </div>
        <p className="cds--type-body-long-01">
          <Link as={NextLink} href="/sign-in" inline>
            Back to sign in
          </Link>
        </p>
      </Stack>
    </>
  );
}
