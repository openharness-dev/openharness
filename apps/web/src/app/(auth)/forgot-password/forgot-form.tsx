"use client";
import NextLink from "next/link";
import { useState } from "react";
import { Button, Link, Stack } from "@carbon/react";
import { FullWidth } from "../full-width";
import { authClient } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";
import { captchaHeaders, Turnstile } from "@/components/turnstile";

export function ForgotForm({ siteKey, nonce }: { siteKey?: string; nonce?: string }) {
  const [captcha, setCaptcha] = useState<string>();
  const { pending, error, done, run } = useAction({ clearAfter: 0 });
  if (done) {
    return (
      <>
        <Alert kind="ok">{done}</Alert>
        <p className="cds--type-body-long-01">
          <Link as={NextLink} href="/sign-in" inline>
            Back to sign in
          </Link>
        </p>
      </>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const email = String(new FormData(e.currentTarget).get("email"));
        run(
          async () => {
            // The same answer whether or not the account exists, so this
            // form cannot be used to discover who has an account.
            await authClient.requestPasswordReset({
              email,
              redirectTo: "/reset-password",
              fetchOptions: { headers: captchaHeaders(captcha) },
            });
          },
          "If an account exists for that email, a reset link is on its way. It expires in 1 hour.",
        );
      }}
    >
      <Stack gap={6}>
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Turnstile siteKey={siteKey} nonce={nonce} onToken={setCaptcha} resetKey={error ?? done} />
        <FullWidth>
          <Button type="submit" disabled={pending || (Boolean(siteKey) && !captcha)}>
            {pending ? "Sending…" : "Send reset link"}
          </Button>
        </FullWidth>
      </Stack>
    </form>
  );
}
