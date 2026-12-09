"use client";
import NextLink from "next/link";
import { useState } from "react";
import { Button, Link, Stack } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import type { PublicAuthConfig } from "@/env";
import { Alert, Field, useAction } from "@/components/form";
import { captchaHeaders, Turnstile } from "@/components/turnstile";
import { FullWidth } from "../full-width";
import { SocialButtons } from "../social-buttons";

export function SignUpForm({ config, next, nonce }: { config: PublicAuthConfig; next: string; nonce?: string }) {
  const [captcha, setCaptcha] = useState<string>();
  const [sentTo, setSentTo] = useState<string>();
  const { pending, error, run } = useAction();

  if (sentTo) {
    return (
      <Alert kind="ok">
        One step left. We sent a link to <strong>{sentTo}</strong>; open it and you&apos;re in. Nothing there? Check
        spam, or sign in and we&apos;ll send a fresh one.
      </Alert>
    );
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const email = String(f.get("email"));
          run(async () => {
            const { error } = await authClient.signUp.email({
              name: String(f.get("name")),
              email,
              password: String(f.get("password")),
              callbackURL: next,
              fetchOptions: { headers: captchaHeaders(captcha) },
            });
            if (error) return errorMessage(error);
            setSentTo(email);
          });
        }}
      >
        <Stack gap={6}>
          <Alert>{error}</Alert>
          <Field label="Name" name="name" autoComplete="name" required maxLength={80} />
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
            hint="At least 12 characters. Passwords found in known data breaches are refused."
          />
          <Turnstile siteKey={config.turnstileSiteKey} nonce={nonce} onToken={setCaptcha} resetKey={error} />
          <FullWidth>
            <Button type="submit" disabled={pending || (Boolean(config.turnstileSiteKey) && !captcha)}>
              {pending ? "Creating account…" : "Create account"}
            </Button>
          </FullWidth>
        </Stack>
      </form>
      {config.github || config.google ? (
        <>
          <p className="cds--type-label-01">or</p>
          <Stack gap={3}>
            <SocialButtons config={config} next={next} />
          </Stack>
        </>
      ) : null}
      <p className="cds--type-body-long-01">
        Already have an account?{" "}
        <Link as={NextLink} href="/sign-in" inline>
          Sign in
        </Link>
      </p>
    </>
  );
}
