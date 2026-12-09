import { Content, LinkButton, Page, PageHeader } from "@/components/carbon";
import { Topbar } from "@/components/topbar";

export default function NotFound() {
  return (
    <>
      <Topbar />
      <Content>
        <Page narrow>
          <PageHeader
            title="Nothing here"
            description="This address doesn't lead anywhere. It may have moved, or the link was mistyped."
            actions={<LinkButton href="/dashboard">Go to OpenHarness</LinkButton>}
          />
        </Page>
      </Content>
    </>
  );
}
