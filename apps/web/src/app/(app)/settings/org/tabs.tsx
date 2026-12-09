"use client";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** The organization's sections as tabs. Each tab is a route: picking one
 *  navigates, and the current route's content shows in its panel. */
export function OrgTabs({ audit, children }: { audit: boolean; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const tabs = [{ href: "/settings/org", label: "Members" }, ...(audit ? [{ href: "/settings/org/audit", label: "Audit log" }] : [])];
  const selected = tabs.find((t) => t.href === path)?.href ?? tabs[0].href;
  return (
    <Tabs value={selected} onValueChange={(href) => router.push(href)} activationMode="manual" className="gap-6">
      <TabsList variant="line" aria-label="Organization">
        {tabs.map((t) => (
          <TabsTrigger key={t.href} value={t.href} onMouseEnter={() => router.prefetch(t.href)}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.href} value={t.href}>
          {t.href === selected ? children : null}
        </TabsContent>
      ))}
    </Tabs>
  );
}
