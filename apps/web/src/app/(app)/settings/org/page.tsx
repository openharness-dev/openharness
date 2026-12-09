import type { Metadata } from "next";
import { and, asc, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { invitation, member, user } from "@/db/schema";
import { assignableRoles, isRole } from "@/lib/permissions";
import { can, requireOrg } from "@/lib/session";
import { Stack } from "@/components/carbon";
import { GeneralSection, LeaveSection, NewOrgSection } from "./general";
import { InviteSection, MembersSection } from "./members";

export const metadata: Metadata = { title: "Organization" };

export default async function OrgPage() {
  const { user: me, org, role } = await requireOrg();
  const [members, invites] = await Promise.all([
    db()
      .select({ id: member.id, userId: member.userId, role: member.role, name: user.name, email: user.email })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, org.id))
      .orderBy(asc(member.createdAt)),
    db()
      .select({ id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt })
      .from(invitation)
      .where(and(eq(invitation.organizationId, org.id), eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date())))
      .orderBy(asc(invitation.createdAt)),
  ]);

  return (
    <Stack gap={7}>
      <MembersSection
        orgId={org.id}
        meId={me.id}
        canManage={can(role, { member: ["update"] })}
        assignable={assignableRoles(role)}
        actorRole={role}
        members={members.map((m) => ({ ...m, role: isRole(m.role) ? m.role : "viewer" }))}
      />
      {can(role, { invitation: ["create"] }) ? (
        <InviteSection
          orgId={org.id}
          assignable={assignableRoles(role)}
          invites={invites.map((i) => ({ id: i.id, email: i.email, role: i.role ?? "developer", expiresAt: i.expiresAt.toISOString() }))}
        />
      ) : null}
      {can(role, { organization: ["update"] }) ? <GeneralSection orgId={org.id} name={org.name} /> : null}
      <NewOrgSection />
      <LeaveSection orgId={org.id} orgName={org.name} />
    </Stack>
  );
}
