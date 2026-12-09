"use client";
import { useState } from "react";
import { InfoIcon } from "@phosphor-icons/react/ssr";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

/** Shown when the session is too old for the security settings: sign out
 *  and back in, returning here. */
export function ReauthNotice() {
  const [busy, setBusy] = useState(false);
  return (
    <Alert role="status">
      <InfoIcon />
      <AlertTitle>Sign in again to manage security settings</AlertTitle>
      <AlertDescription>
        <p>Your password, passkeys and signed-in devices need a sign-in from the last hour.</p>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await authClient.signOut();
            } finally {
              window.location.assign("/sign-in?next=%2Fsettings%2Faccount");
            }
          }}
        >
          {busy ? "Signing out…" : "Sign in again"}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
