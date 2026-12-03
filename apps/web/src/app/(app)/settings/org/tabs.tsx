"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function OrgTabs({ audit }: { audit: boolean }) {
  const path = usePathname();
  const tabs = [{ href: "/settings/org", label: "Members" }, ...(audit ? [{ href: "/settings/org/audit", label: "Audit log" }] : [])];
  return (
    <nav className="subnav" aria-label="Organization">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
