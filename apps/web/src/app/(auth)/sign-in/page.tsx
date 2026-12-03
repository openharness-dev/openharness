import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { publicAuthConfig } from "@/env";
import { getSession } from "@/lib/session";
import { safeNext } from "@/lib/safe-next";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const target = safeNext(next);
  if (await getSession()) redirect(target);
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <h1>Sign in</h1>
      <p>Welcome back. Your harnesses and orgs are waiting.</p>
      <SignInForm config={publicAuthConfig()} next={target} nonce={nonce} initialError={error ? "Sign-in with that provider failed. Try again." : undefined} />
    </>
  );
}
