import type { Metadata } from "next";
import { TopbarFrame } from "@/components/topbar";
import { listMyOrgs, requireOrg } from "@/lib/session";
import { AppNav } from "./app-nav";

export const metadata: Metadata = { robots: { index: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, org } = await requireOrg();
  const orgs = await listMyOrgs(user.id);
  return (
    <>
      <TopbarFrame>
        <AppNav orgs={orgs.map(({ id, name }) => ({ id, name }))} activeOrgId={org.id} />
      </TopbarFrame>
      {children}
    </>
  );
}
