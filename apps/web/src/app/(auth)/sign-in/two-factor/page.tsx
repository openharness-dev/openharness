import type { Metadata } from "next";
import { PageHeader } from "@/components/carbon";
import { TwoFactorForm } from "./two-factor-form";

export const metadata: Metadata = { title: "Two-factor check" };

export default function TwoFactorPage() {
  return (
    <>
      <PageHeader title="Two-factor check" description="Enter the 6-digit code from your authenticator app." />
      <TwoFactorForm />
    </>
  );
}
