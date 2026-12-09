"use client";
import { Button } from "@carbon/react";
import { FullWidth } from "./full-width";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, NAVIGATING, useAction } from "@/components/form";
import type { PublicAuthConfig } from "@/env";

export function SocialButtons({ config, next }: { config: PublicAuthConfig; next: string }) {
  const { pending, error, run } = useAction();
  const providers = [
    config.github ? { id: "github" as const, label: "Continue with GitHub" } : null,
    config.google ? { id: "google" as const, label: "Continue with Google" } : null,
  ].filter((p) => p !== null);
  if (!providers.length) return null;
  return (
    <>
      <Alert>{error}</Alert>
      {providers.map((p) => (
        <FullWidth key={p.id}>
          <Button
            type="button"
            kind="tertiary"
            disabled={pending}
            onClick={() =>
              run(async () => {
                // Redirects to the provider on success.
                const { error } = await authClient.signIn.social({
                  provider: p.id,
                  callbackURL: next,
                  errorCallbackURL: "/sign-in?error=oauth",
                });
                if (error) return errorMessage(error);
                return NAVIGATING;
              })
            }
          >
            {pending ? "Redirecting…" : p.label}
          </Button>
        </FullWidth>
      ))}
    </>
  );
}
