import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { publicAuthConfig } from "@/env";
import { getSession } from "@/lib/session";
import { safeNext } from "@/lib/safe-next";
import { PageHeader } from "@/components/carbon";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Create your account" };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const target = safeNext((await searchParams).next);
  if (await getSession()) redirect(target);
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <PageHeader
        title="Build your agent"
        description="Shape every part of the harness, test it live, then ship it to your own AWS, Google Cloud or Azure account. Free to start."
      />
      <SignUpForm config={publicAuthConfig()} next={target} nonce={nonce} />
    </>
  );
}
