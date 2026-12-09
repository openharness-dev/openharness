"use client";
import NextLink from "next/link";
import { useState } from "react";
import { Button, Checkbox, Link, Stack } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import type { PublicAuthConfig } from "@/env";
import { Alert, Field, NAVIGATING, useAction } from "@/components/form";
import { captchaHeaders, Turnstile } from "@/components/turnstile";
import { FullWidth } from "../full-width";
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
        <Stack gap={6}>
          <Alert>{error ?? initialError}</Alert>
          <Field label="Email" name="email" type="email" autoComplete="username webauthn" required />
          <Field label="Password" name="password" type="password" autoComplete="current-password" required />
          <Checkbox id="remember" name="remember" labelText="Keep me signed in on this device" defaultChecked />
          <Turnstile siteKey={config.turnstileSiteKey} nonce={nonce} onToken={setCaptcha} resetKey={error} />
          <FullWidth>
            <Button type="submit" disabled={pending || (Boolean(config.turnstileSiteKey) && !captcha)}>
              {pending ? "Signing in…" : "Sign in"}
            </Button>
          </FullWidth>
        </Stack>
      </form>
      <p className="cds--type-label-01">or</p>
      <Stack gap={3}>
        <FullWidth>
          <Button
            type="button"
            kind="tertiary"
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
        </FullWidth>
        <SocialButtons config={config} next={next} />
      </Stack>
      <Stack gap={3}>
        <p className="cds--type-body-long-01">
          <Link as={NextLink} href="/forgot-password" inline>
            Forgot your password?
          </Link>
        </p>
        <p className="cds--type-body-long-01">
          New here?{" "}
          <Link as={NextLink} href={`/sign-up${next !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : ""}`} inline>
            Create an account
          </Link>
        </p>
      </Stack>
    </>
  );
}
