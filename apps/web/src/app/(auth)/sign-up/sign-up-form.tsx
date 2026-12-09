"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { TextLink } from "@/components/page";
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
        <div className="flex flex-col gap-6">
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
          <Button type="submit" className="w-full" disabled={pending || (Boolean(config.turnstileSiteKey) && !captcha)}>
            {pending ? "Creating account…" : "Create account"}
          </Button>
        </div>
      </form>
      {config.github || config.google ? (
        <>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Separator className="flex-1 data-horizontal:w-auto" />
            or
            <Separator className="flex-1 data-horizontal:w-auto" />
          </div>
          <div className="flex flex-col gap-2">
            <SocialButtons config={config} next={next} />
          </div>
        </>
      ) : null}
      <p>
        Already have an account? <TextLink href="/sign-in">Sign in</TextLink>
      </p>
    </>
  );
}
