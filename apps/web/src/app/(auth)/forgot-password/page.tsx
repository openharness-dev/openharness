import type { Metadata } from "next";
import { headers } from "next/headers";
import { publicAuthConfig } from "@/env";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Reset your password" };

export default async function ForgotPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <h1>Reset your password</h1>
      <p>Enter your email and we&apos;ll send a reset link. It works once, for an hour.</p>
      <ForgotForm siteKey={publicAuthConfig().turnstileSiteKey} nonce={nonce} />
    </>
  );
}
