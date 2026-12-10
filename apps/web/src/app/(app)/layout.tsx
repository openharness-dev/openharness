import type { Metadata } from "next";
import { cookies } from "next/headers";
import { can, listMyOrgs, requireOrg } from "@/lib/session";
import { Sidebar } from "./sidebar";

export const metadata: Metadata = { robots: { index: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, org, role } = await requireOrg();
  const orgs = await listMyOrgs(user.id);
  const jar = await cookies();
  const collapsed = jar.get("oh-sidebar")?.value;
  const theme = jar.get("oh-theme")?.value;
  return (
    <Sidebar
      orgs={orgs.map(({ id, name }) => ({ id, name }))}
      activeOrgId={org.id}
      user={{ name: user.name, email: user.email }}
      canAudit={can(role, { audit: ["read"] })}
      savedCollapsed={collapsed === "collapsed" ? true : collapsed === "expanded" ? false : undefined}
      savedTheme={theme === "light" || theme === "dark" ? theme : undefined}
    >
      {children}
    </Sidebar>
  );
}
