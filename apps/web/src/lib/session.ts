import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { member, organization } from "@/db/schema";
import { auth } from "@/lib/auth";
import { withRequestInfo } from "@/lib/audit";
import { isRole, roles, type Role } from "@/lib/permissions";

// The data-access layer for auth. Every page, server action and route handler
// that needs a user calls these; nothing relies on src/proxy.ts for access
// control (see CVE-2025-29927 for why).

export const getSession = cache(async () => {
  return auth().api.getSession({ headers: await headers() });
});

/** The signed-in user, or a redirect to sign-in that comes back here. */
export async function requireUser(next = "/dashboard") {
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  return session;
}

export type OrgContext = {
  user: Awaited<ReturnType<typeof requireUser>>["user"];
  session: Awaited<ReturnType<typeof requireUser>>["session"];
  org: { id: string; name: string; slug: string };
  role: Role;
};

function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "workspace"
  );
}

/** Calls auth APIs with the request's headers, recording IP and user agent for the audit log. */
export async function authApi<T>(fn: (h: Headers) => Promise<T>): Promise<T> {
  const h = new Headers(await headers());
  return withRequestInfo(h, () => fn(h));
}

/**
 * The signed-in user, their active org and their role in it. A user with no
 * org gets a personal workspace; without a valid active org on the session,
 * the user's first org is used.
 */
export const requireOrg = cache(async (): Promise<OrgContext> => {
  const { user, session } = await requireUser();
  const memberships = await db()
    .select({ id: organization.id, name: organization.name, slug: organization.slug, role: member.role })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .where(eq(member.userId, user.id))
    .orderBy(asc(member.createdAt));

  let active = memberships.find((m) => m.id === session.activeOrganizationId) ?? memberships[0];

  if (!active) {
    // The slug includes part of the user id, so two concurrent first loads
    // cannot both create a workspace: the second hits the unique slug and
    // reads the first one's instead. The active org is not switched here
    // (pages cannot set cookies); the org switcher does that.
    const base = slugify(user.name || user.email.split("@")[0]);
    const slug = `${base}-${user.id.slice(-6)}`;
    try {
      await authApi((h) =>
        auth().api.createOrganization({
          headers: h,
          body: { name: `${user.name || user.email.split("@")[0]}'s workspace`, slug, keepCurrentActiveOrganization: true },
        }),
      );
    } catch (err) {
      const [existing] = await db().select({ id: organization.id }).from(organization).where(eq(organization.slug, slug));
      if (!existing) throw err;
    }
    const [created] = await db()
      .select({ id: organization.id, name: organization.name, slug: organization.slug, role: member.role })
      .from(member)
      .innerJoin(organization, eq(member.organizationId, organization.id))
      .where(and(eq(member.userId, user.id), eq(organization.slug, slug)));
    if (!created) throw new Error("Could not create a workspace");
    active = created;
  }

  const role = isRole(active.role) ? active.role : "viewer";
  return { user, session, org: { id: active.id, name: active.name, slug: active.slug }, role };
});

/** All orgs the user belongs to, for the switcher. */
export async function listMyOrgs(userId: string) {
  return db()
    .select({ id: organization.id, name: organization.name, slug: organization.slug, role: member.role })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .where(eq(member.userId, userId))
    .orderBy(asc(organization.name));
}

type Statements = Parameters<(typeof roles)["owner"]["authorize"]>[0];

/** Whether a role allows every listed action, e.g. can(role, { member: ["update"] }). */
export function can(role: Role, request: Statements): boolean {
  return roles[role].authorize(request).success;
}

/** The member row for a user in an org, or undefined. */
export async function membershipOf(orgId: string, userId: string) {
  const [row] = await db()
    .select()
    .from(member)
    .where(and(eq(member.organizationId, orgId), eq(member.userId, userId)))
    .limit(1);
  return row;
}
