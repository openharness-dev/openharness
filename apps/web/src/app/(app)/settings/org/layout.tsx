import { requireOrg, can } from "@/lib/session";
import { OrgTabs } from "./tabs";

export default async function OrgLayout({ children }: { children: React.ReactNode }) {
  const { org, role } = await requireOrg();
  return (
    <main className="page">
      <h1 className="page-title">{org.name}</h1>
      <p className="page-sub mono">{org.slug}</p>
      <OrgTabs audit={can(role, { audit: ["read"] })} />
      {children}
    </main>
  );
}
