import type { Metadata } from "next";
import { auth } from "@/lib/auth";
import { authApi, requireOrg } from "@/lib/session";
import { ProfileSection, EmailSection, PasswordSection } from "./profile";
import { TwoFactorSection } from "./two-factor";
import { PasskeysSection } from "./passkeys";
import { SessionsSection } from "./sessions";
import { ReauthNotice } from "./reauth";
import { Page, PageHeader } from "@/components/carbon";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const { user, session } = await requireOrg();
  // Some of these need a recent sign-in (Better Auth's freshAge, 1 hour).
  // With an older session, show what loads and offer to sign in again
  // instead of failing the whole page.
  const [accounts, passkeys, sessions] = await Promise.all([
    fresh(authApi((h) => auth().api.listUserAccounts({ headers: h }))),
    fresh(authApi((h) => auth().api.listPasskeys({ headers: h }))),
    fresh(authApi((h) => auth().api.listSessions({ headers: h }))),
  ]);
  const stale = !accounts || !passkeys || !sessions;
  const hasPassword = accounts ? accounts.some((a) => a.providerId === "credential") : true;
  return (
    <Page narrow>
      <PageHeader title="Account" description={user.email} />
      {stale ? <ReauthNotice /> : null}
      <ProfileSection name={user.name} />
      <EmailSection email={user.email} />
      {accounts ? <PasswordSection hasPassword={hasPassword} /> : null}
      {accounts ? <TwoFactorSection enabled={Boolean(user.twoFactorEnabled)} hasPassword={hasPassword} /> : null}
      {passkeys ? (
        <PasskeysSection
          passkeys={passkeys.map((p) => ({
            id: p.id,
            name: p.name ?? "Passkey",
            createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
          }))}
        />
      ) : null}
      {sessions ? (
        <SessionsSection
          currentToken={session.token}
          sessions={sessions.map((s) => ({
            token: s.token,
            userAgent: s.userAgent ?? "",
            ipAddress: s.ipAddress ?? "",
            createdAt: new Date(s.createdAt).toISOString(),
          }))}
        />
      ) : null}
    </Page>
  );
}

/** The result, or null when Better Auth wants a fresher sign-in. */
async function fresh<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if ((e as { body?: { code?: string } }).body?.code === "SESSION_NOT_FRESH") return null;
    throw e;
  }
}
