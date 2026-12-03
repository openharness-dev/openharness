"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { authClient } from "@/lib/auth-client";
import { switchOrg } from "./actions";

export function AppNav({
  orgs,
  activeOrgId,
}: {
  orgs: { id: string; name: string }[];
  activeOrgId: string;
}) {
  const path = usePathname();
  const router = useRouter();
  const [pending, start] = useTransition();
  const current = (href: string) => (path === href || path.startsWith(`${href}/`) ? "page" : undefined);

  return (
    <nav className="app-nav" aria-label="Main">
      <label className="org-switch">
        <span className="sr-only">Organization</span>
        <select
          value={activeOrgId}
          disabled={pending}
          onChange={(e) => {
            const id = e.target.value;
            start(async () => {
              const err = await switchOrg(id);
              if (err) alert(err);
              router.refresh();
            });
          }}
        >
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <Link href="/dashboard" aria-current={current("/dashboard")}>
        Dashboard
      </Link>
      <Link href="/harnesses" aria-current={current("/harnesses")}>
        Harnesses
      </Link>
      <Link href="/deployments" aria-current={current("/deployments")}>
        Deployments
      </Link>
      <a href="/build" className="hide-sm">
        Builder
      </a>
      <Link href="/settings/org" aria-current={current("/settings/org")}>
        Org
      </Link>
      <Link href="/settings/account" aria-current={current("/settings/account")}>
        Account
      </Link>
      <button
        type="button"
        className="linklike hide-sm"
        onClick={async () => {
          await authClient.signOut();
          window.location.assign("/");
        }}
      >
        Sign out
      </button>
    </nav>
  );
}
