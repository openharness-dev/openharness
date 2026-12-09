import { LinkButton, Page, PageHeader } from "@/components/page";

/** A missing harness, deployment or page, inside the app shell. */
export default function AppNotFound() {
  return (
    <Page narrow>
      <PageHeader
        eyebrow="404"
        title="Nothing here"
        description="It may have been deleted, or it belongs to an organization you're not in right now. Check the organization switcher, or head back."
        actions={
          <>
            <LinkButton href="/dashboard">Go to overview</LinkButton>
            <LinkButton variant="outline" href="/harnesses">
              Harnesses
            </LinkButton>
          </>
        }
      />
    </Page>
  );
}
