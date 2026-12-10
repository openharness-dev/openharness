import { Page, PageHeader } from "@/components/page";
import { requireOrg, can } from "@/lib/session";
import { OrgTabs } from "./tabs";

export default async function OrgLayout({ children }: { children: React.ReactNode }) {
  const { org, role } = await requireOrg();
  return (
    <Page narrow>
      <PageHeader title={org.name} description={<span className="font-mono text-sm">{org.slug}</span>} />
      <OrgTabs audit={can(role, { audit: ["read"] })}>{children}</OrgTabs>
    </Page>
  );
}
