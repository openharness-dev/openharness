import type { Metadata } from "next";
import { cookies } from "next/headers";
import { can, listMyOrgs, requireOrg } from "@/lib/session";
import { Sidebar } from "./sidebar";

export const metadata: Metadata = { robots: { index: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, org, role } = await requireOrg();
  const orgs = await listMyOrgs(user.id);
  const saved = (await cookies()).get("oh-sidebar")?.value;
  return (
    <div className="app-shell">
      <Sidebar
        orgs={orgs.map(({ id, name }) => ({ id, name }))}
        activeOrgId={org.id}
        user={{ name: user.name, email: user.email }}
        canAudit={can(role, { audit: ["read"] })}
        savedCollapsed={saved === "collapsed" ? true : saved === "expanded" ? false : undefined}
      />
      <div className="app-main">{children}</div>
    </div>
  );
}
