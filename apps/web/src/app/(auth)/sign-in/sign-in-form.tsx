"use client";
import { useState } from "react";
import { FingerprintIcon } from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { TextLink } from "@/components/page";
import { authClient, errorMessage } from "@/lib/auth-client";
import type { PublicAuthConfig } from "@/env";
import { Alert, Field, NAVIGATING, useAction } from "@/components/form";
import { captchaHeaders, Turnstile } from "@/components/turnstile";
import { SocialButtons } from "../social-buttons";

export function SignInForm({
  config,
  next,
  nonce,
  initialError,
}: {
  config: PublicAuthConfig;
  next: string;
  nonce?: string;
  initialError?: string;
}) {
  const [captcha, setCaptcha] = useState<string>();
  const { pending, error, run } = useAction();

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(async () => {
            const { data, error } = await authClient.signIn.email({
              email: String(f.get("email")),
              password: String(f.get("password")),
              rememberMe: f.get("remember") === "on",
              fetchOptions: { headers: captchaHeaders(captcha) },
            });
            if (error) return errorMessage(error);
            // With two-factor on, the plugin has already redirected.
            if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) return;
            window.location.assign(next);
            return NAVIGATING;
          });
        }}
      >
        <div className="flex flex-col gap-6">
          <Alert>{error ?? initialError}</Alert>
          <Field label="Email" name="email" type="email" autoComplete="username webauthn" required />
          <Field label="Password" name="password" type="password" autoComplete="current-password" required />
          <div className="flex items-center gap-2">
            <Checkbox id="remember" name="remember" defaultChecked />
            <Label htmlFor="remember">Keep me signed in on this device</Label>
          </div>
          <Turnstile siteKey={config.turnstileSiteKey} nonce={nonce} onToken={setCaptcha} resetKey={error} />
          <Button type="submit" className="w-full" disabled={pending || (Boolean(config.turnstileSiteKey) && !captcha)}>
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </div>
      </form>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Separator className="flex-1 data-horizontal:w-auto" />
        or
        <Separator className="flex-1 data-horizontal:w-auto" />
      </div>
      <div className="flex flex-col gap-2">
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const res = await authClient.signIn.passkey();
              if (res?.error) return errorMessage(res.error);
              window.location.assign(next);
              return NAVIGATING;
            })
          }
        >
          <FingerprintIcon data-icon="inline-start" />
          Sign in with a passkey
        </Button>
        <SocialButtons config={config} next={next} />
      </div>
      <div className="flex flex-col gap-2">
        <p>
          <TextLink href="/forgot-password">Forgot your password?</TextLink>
        </p>
        <p>
          New here?{" "}
          <TextLink href={`/sign-up${next !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : ""}`}>Create an account</TextLink>
        </p>
      </div>
    </>
  );
}
