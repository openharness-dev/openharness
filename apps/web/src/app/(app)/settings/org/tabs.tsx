"use client";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Tab, TabList, TabPanel, TabPanels, Tabs } from "@carbon/react";

/** The organization's sections as Carbon tabs. Each tab is a route: picking
 *  one navigates, and the current route's content shows in its panel. */
export function OrgTabs({ audit, children }: { audit: boolean; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const tabs = [{ href: "/settings/org", label: "Members" }, ...(audit ? [{ href: "/settings/org/audit", label: "Audit log" }] : [])];
  const selected = Math.max(
    0,
    tabs.findIndex((t) => t.href === path),
  );
  return (
    <Tabs selectedIndex={selected} onChange={({ selectedIndex }) => router.push(tabs[selectedIndex].href)}>
      <TabList aria-label="Organization" activation="manual">
        {tabs.map((t) => (
          <Tab key={t.href} onMouseEnter={() => router.prefetch(t.href)}>
            {t.label}
          </Tab>
        ))}
      </TabList>
      <TabPanels>
        {tabs.map((t, i) => (
          <TabPanel key={t.href}>{i === selected ? children : null}</TabPanel>
        ))}
      </TabPanels>
    </Tabs>
  );
}
