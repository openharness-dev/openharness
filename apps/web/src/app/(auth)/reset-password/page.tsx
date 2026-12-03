import type { Metadata } from "next";
import Link from "next/link";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  if (!token || error) {
    return (
      <>
        <h1>Link expired</h1>
        <p>This reset link is invalid or has expired.</p>
        <Link className="btn block" href="/forgot-password">
          Get a new link
        </Link>
      </>
    );
  }
  return (
    <>
      <h1>Choose a new password</h1>
      <p>This signs you out on every other device.</p>
      <ResetForm token={token} />
    </>
  );
}
