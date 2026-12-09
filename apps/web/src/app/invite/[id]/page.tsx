import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { invitation, organization, user } from "@/db/schema";
import { Topbar } from "@/components/topbar";
import { Column, Content, Grid, LinkButton, PageHeader, Stack } from "@/components/carbon";
import { FullWidth } from "../../(auth)/full-width";
import { ROLE_LABELS, isRole } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { InviteActions } from "./invite-actions";

export const metadata: Metadata = { title: "Invitation", robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user: me } = await requireUser(`/invite/${encodeURIComponent(id)}`);
  const [inv] = await db()
    .select({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      orgName: organization.name,
      inviterName: user.name,
    })
    .from(invitation)
    .innerJoin(organization, eq(invitation.organizationId, organization.id))
    .innerJoin(user, eq(invitation.inviterId, user.id))
    .where(eq(invitation.id, id))
    .limit(1);

  let body: React.ReactNode;
  // The same message for "no such invite" and "not for you", so invite ids
  // cannot be used to learn about other people's invitations.
  if (!inv || inv.email.toLowerCase() !== me.email.toLowerCase()) {
    body = (
      <>
        <PageHeader
          title="Invitation not found"
          description={
            <>
              This invitation doesn&apos;t exist or was sent to a different email address. You&apos;re signed in as{" "}
              <strong>{me.email}</strong>.
            </>
          }
        />
        <FullWidth>
          <LinkButton href="/dashboard">Go to your overview</LinkButton>
        </FullWidth>
      </>
    );
  } else if (inv.status !== "pending" || inv.expiresAt < new Date()) {
    body = (
      <>
        <PageHeader
          title="This invitation has expired"
          description={<>Ask {inv.inviterName || "the person who invited you"} to send a new one.</>}
        />
        <FullWidth>
          <LinkButton href="/dashboard">Go to your overview</LinkButton>
        </FullWidth>
      </>
    );
  } else {
    body = (
      <>
        <PageHeader
          title={<>Join {inv.orgName}</>}
          description={
            <>
              {inv.inviterName || "Someone"} wants you on <strong>{inv.orgName}</strong> as{" "}
              {isRole(inv.role) ? ROLE_LABELS[inv.role] : inv.role}. Build, test and ship agents together.
            </>
          }
        />
        <InviteActions id={inv.id} />
      </>
    );
  }

  return (
    <>
      <Topbar />
      <Content>
        <Grid>
          <Column sm={4} md={4} lg={6} xlg={5}>
            <Stack gap={7}>{body}</Stack>
          </Column>
        </Grid>
      </Content>
    </>
  );
}
