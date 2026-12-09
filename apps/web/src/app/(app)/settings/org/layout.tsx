import { Page, PageHeader } from "@/components/carbon";
import { requireOrg, can } from "@/lib/session";
import { OrgTabs } from "./tabs";

export default async function OrgLayout({ children }: { children: React.ReactNode }) {
  const { org, role } = await requireOrg();
  return (
    <Page narrow>
      <PageHeader title={org.name} description={<span className="cds--type-code-02">{org.slug}</span>} />
      <OrgTabs audit={can(role, { audit: ["read"] })}>{children}</OrgTabs>
    </Page>
  );
}
