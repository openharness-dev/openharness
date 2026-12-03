"use client";
import { authClient } from "@/lib/auth-client";
import type { PublicAuthConfig } from "@/env";

export function SocialButtons({ config, next }: { config: PublicAuthConfig; next: string }) {
  const providers = [
    config.github ? { id: "github" as const, label: "Continue with GitHub" } : null,
    config.google ? { id: "google" as const, label: "Continue with Google" } : null,
  ].filter((p) => p !== null);
  return providers.map((p) => (
    <button
      key={p.id}
      type="button"
      className="btn secondary block"
      onClick={() =>
        authClient.signIn.social({ provider: p.id, callbackURL: next, errorCallbackURL: "/sign-in?error=oauth" })
      }
    >
      {p.label}
    </button>
  ));
}
