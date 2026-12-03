"use client";
import { createAuthClient } from "better-auth/react";
import { organizationClient, twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";
import { ac, roles } from "@/lib/permissions";

export const authClient = createAuthClient({
  plugins: [
    organizationClient({ ac, roles }),
    twoFactorClient({
      onTwoFactorRedirect() {
        window.location.href = "/sign-in/two-factor";
      },
    }),
    passkeyClient(),
  ],
});

/** Better Auth error → one readable sentence. */
export function errorMessage(error: { message?: string; statusText?: string; code?: string } | null | undefined): string {
  if (!error) return "Something went wrong. Try again.";
  if (error.code === "EMAIL_NOT_VERIFIED") return "Verify your email first: we sent you a link when you signed up.";
  return error.message || error.statusText || "Something went wrong. Try again.";
}
