"use client";
import { GithubLogoIcon, GoogleLogoIcon } from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, NAVIGATING, useAction } from "@/components/form";
import type { PublicAuthConfig } from "@/env";

export function SocialButtons({ config, next }: { config: PublicAuthConfig; next: string }) {
  const { pending, error, run } = useAction();
  const providers = [
    config.github ? { id: "github" as const, label: "Continue with GitHub", Icon: GithubLogoIcon } : null,
    config.google ? { id: "google" as const, label: "Continue with Google", Icon: GoogleLogoIcon } : null,
  ].filter((p) => p !== null);
  if (!providers.length) return null;
  return (
    <>
      <Alert>{error}</Alert>
      {providers.map((p) => (
        <Button
          key={p.id}
          type="button"
          variant="outline"
          className="w-full"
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
          <p.Icon data-icon="inline-start" />
          {pending ? "Redirecting…" : p.label}
        </Button>
      ))}
    </>
  );
}
