"use client";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@carbon/react";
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
        <p className="auth-alt">
          <Link href="/sign-in">Back to sign in</Link>
        </p>
      </>
    );
  }
  return (
    <form
      className="form"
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
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Turnstile siteKey={siteKey} nonce={nonce} onToken={setCaptcha} resetKey={error ?? done} />
      <Button type="submit" className="block" disabled={pending || (Boolean(siteKey) && !captcha)}>
        {pending ? "Sending…" : "Send reset link"}
      </Button>
    </form>
  );
}
