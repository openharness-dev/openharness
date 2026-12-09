"use client";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import type { PublicAuthConfig } from "@/env";
import { Alert, Field, useAction } from "@/components/form";
import { captchaHeaders, Turnstile } from "@/components/turnstile";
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
        className="form"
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
        <Button type="submit" className="block" disabled={pending || (Boolean(config.turnstileSiteKey) && !captcha)}>
          {pending ? "Creating account…" : "Create account"}
        </Button>
      </form>
      {config.github || config.google ? (
        <>
          <div className="divider">or</div>
          <div className="form">
            <SocialButtons config={config} next={next} />
          </div>
        </>
      ) : null}
      <p className="auth-alt">
        Already have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </>
  );
}
