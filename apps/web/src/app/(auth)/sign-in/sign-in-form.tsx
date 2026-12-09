"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, Checkbox } from "@carbon/react";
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
        className="form"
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
        <Alert>{error ?? initialError}</Alert>
        <Field label="Email" name="email" type="email" autoComplete="username webauthn" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Checkbox id="remember" name="remember" labelText="Keep me signed in on this device" defaultChecked />
        <Turnstile siteKey={config.turnstileSiteKey} nonce={nonce} onToken={setCaptcha} resetKey={error} />
        <Button type="submit" className="block" disabled={pending || (Boolean(config.turnstileSiteKey) && !captcha)}>
          {pending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <div className="divider">or</div>
      <div className="form">
        <Button
          type="button"
          kind="tertiary"
          className="block"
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
          Sign in with a passkey
        </Button>
        <SocialButtons config={config} next={next} />
      </div>
      <p className="auth-alt">
        <Link href="/forgot-password">Forgot your password?</Link>
        <br />
        New here? <Link href={`/sign-up${next !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : ""}`}>Create an account</Link>
      </p>
    </>
  );
}
