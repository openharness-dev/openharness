import type { Metadata } from "next";
import { TwoFactorForm } from "./two-factor-form";

export const metadata: Metadata = { title: "Two-factor check" };

export default function TwoFactorPage() {
  return (
    <>
      <h1>Two-factor check</h1>
      <p>Enter the 6-digit code from your authenticator app.</p>
      <TwoFactorForm />
    </>
  );
}
