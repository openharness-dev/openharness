"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { TextLink } from "@/components/page";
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
        <div className="flex flex-col gap-6">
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
          <div className="flex items-center gap-2">
            <Checkbox id="trust" name="trust" />
            <Label htmlFor="trust">Trust this device for 30 days</Label>
          </div>
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? "Checking…" : "Verify"}
          </Button>
        </div>
      </form>
      <div className="flex flex-col items-start gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setBackup(!backup)}>
          {backup ? "Use your authenticator app" : "Lost your device? Use a backup code"}
        </Button>
        <p>
          <TextLink href="/sign-in">Back to sign in</TextLink>
        </p>
      </div>
    </>
  );
}
