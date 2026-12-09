import type { Metadata } from "next";
import { LinkButton, PageHeader } from "@/components/carbon";
import { FullWidth } from "../full-width";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  if (!token || error) {
    return (
      <>
        <PageHeader title="This link has expired" description="Reset links work once, for an hour. Ask for a fresh one and try again." />
        <FullWidth>
          <LinkButton href="/forgot-password">Get a new link</LinkButton>
        </FullWidth>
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
