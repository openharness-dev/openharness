import type { Metadata } from "next";
import { headers } from "next/headers";
import { publicAuthConfig } from "@/env";
import { PageHeader } from "@/components/carbon";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Reset your password" };

export default async function ForgotPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <PageHeader title="Reset your password" description="Enter your email and we'll send a reset link. It works once, for an hour." />
      <ForgotForm siteKey={publicAuthConfig().turnstileSiteKey} nonce={nonce} />
    </>
  );
}
