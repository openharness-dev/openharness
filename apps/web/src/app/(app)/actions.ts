"use server";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { authApi, membershipOf, requireUser } from "@/lib/session";

/** Makes an org the session's active org, after checking membership. */
export async function switchOrg(orgId: string): Promise<string | undefined> {
  const { user } = await requireUser();
  if (typeof orgId !== "string" || !(await membershipOf(orgId, user.id))) return "You are not a member of that organization.";
  await authApi((h) => auth().api.setActiveOrganization({ headers: h, body: { organizationId: orgId } }));
  revalidatePath("/", "layout");
}
