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
      <p>We&apos;ll email you a link to choose a new one.</p>
      <ForgotForm siteKey={publicAuthConfig().turnstileSiteKey} nonce={nonce} />
    </>
  );
}
