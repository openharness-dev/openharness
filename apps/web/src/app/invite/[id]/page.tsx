import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { invitation, organization, user } from "@/db/schema";
import { Topbar } from "@/components/topbar";
import { LinkButton } from "@/components/carbon";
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
        <h1>Invitation not found</h1>
        <p>
          This invitation doesn&apos;t exist or was sent to a different email address. You&apos;re signed in as{" "}
          <strong>{me.email}</strong>.
        </p>
        <LinkButton className="block" href="/dashboard">
          Go to your overview
        </LinkButton>
      </>
    );
  } else if (inv.status !== "pending" || inv.expiresAt < new Date()) {
    body = (
      <>
        <h1>This invitation has expired</h1>
        <p>Ask {inv.inviterName || "the person who invited you"} to send a new one.</p>
        <LinkButton className="block" href="/dashboard">
          Go to your overview
        </LinkButton>
      </>
    );
  } else {
    body = (
      <>
        <h1>Join {inv.orgName}</h1>
        <p>
          {inv.inviterName || "Someone"} wants you on <strong>{inv.orgName}</strong> as{" "}
          {isRole(inv.role) ? ROLE_LABELS[inv.role] : inv.role}. Build, test and ship agents together.
        </p>
        <InviteActions id={inv.id} />
      </>
    );
  }

  return (
    <>
      <Topbar />
      <main className="auth">
        <div className="card auth-card">{body}</div>
      </main>
    </>
  );
}
