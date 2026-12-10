import type { Metadata } from "next";
import { LinkButton, PageHeader } from "@/components/page";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  if (!token || error) {
    return (
      <>
        <PageHeader title="This link has expired" description="Reset links work once, for an hour. Ask for a fresh one and try again." />
        <LinkButton href="/forgot-password" className="w-full">
          Get a new link
        </LinkButton>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Choose a new password" description="Every other device is signed out, so only you hold the keys." />
      <ResetForm token={token} />
    </>
  );
}
