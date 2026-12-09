"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, Checkbox } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, NAVIGATING, useAction } from "@/components/form";

export function TwoFactorForm() {
  const [backup, setBackup] = useState(false);
  const { pending, error, run } = useAction();
  return (
    <>
      <form
        className="form"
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
        <Alert>{error}</Alert>
        {backup ? (
          <Field key="backup" label="Backup code" name="code" autoComplete="one-time-code" required className="code" />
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
            className="code"
          />
        )}
        <Checkbox id="trust" name="trust" labelText="Trust this device for 30 days" />
        <Button type="submit" className="block" disabled={pending}>
          {pending ? "Checking…" : "Verify"}
        </Button>
      </form>
      <p className="auth-alt">
        <button type="button" className="linklike" onClick={() => setBackup(!backup)}>
          {backup ? "Use your authenticator app" : "Lost your device? Use a backup code"}
        </button>
        <br />
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </>
  );
}
