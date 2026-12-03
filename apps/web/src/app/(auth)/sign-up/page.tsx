import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { publicAuthConfig } from "@/env";
import { getSession } from "@/lib/session";
import { safeNext } from "@/lib/safe-next";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const target = safeNext((await searchParams).next);
  if (await getSession()) redirect(target);
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <h1>Create an account</h1>
      <p>Save harnesses, work with your team, and (soon) deploy to your own cloud.</p>
      <SignUpForm config={publicAuthConfig()} next={target} nonce={nonce} />
    </>
  );
}
