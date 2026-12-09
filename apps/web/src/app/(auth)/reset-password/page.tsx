import type { Metadata } from "next";
import { LinkButton } from "@/components/carbon";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  if (!token || error) {
    return (
      <>
        <h1>This link has expired</h1>
        <p>Reset links work once, for an hour. Ask for a fresh one and try again.</p>
        <LinkButton className="block" href="/forgot-password">
          Get a new link
        </LinkButton>
      </>
    );
  }
  return (
    <>
      <h1>Choose a new password</h1>
      <p>Every other device is signed out, so only you hold the keys.</p>
      <ResetForm token={token} />
    </>
  );
}
