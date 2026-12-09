"use client";
import { Button, InlineNotification } from "@carbon/react";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Shown when the session is too old for the security settings: sign out
 *  and back in, returning here. */
export function ReauthNotice() {
  const [busy, setBusy] = useState(false);
  return (
    <InlineNotification
      kind="info"
      lowContrast
      hideCloseButton
      title="Sign in again to manage security settings"
      subtitle="Your password, passkeys and signed-in devices need a sign-in from the last hour."
    >
      <div>
        <Button
          kind="tertiary"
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
      </div>
    </InlineNotification>
  );
}
