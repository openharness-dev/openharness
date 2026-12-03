import type { Metadata } from "next";
import { auth } from "@/lib/auth";
import { authApi, requireOrg } from "@/lib/session";
import { ProfileSection, EmailSection, PasswordSection } from "./profile";
import { TwoFactorSection } from "./two-factor";
import { PasskeysSection } from "./passkeys";
import { SessionsSection } from "./sessions";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const { user, session } = await requireOrg();
  const [accounts, passkeys, sessions] = await Promise.all([
    authApi((h) => auth().api.listUserAccounts({ headers: h })),
    authApi((h) => auth().api.listPasskeys({ headers: h })),
    authApi((h) => auth().api.listSessions({ headers: h })),
  ]);
  const hasPassword = accounts.some((a) => a.providerId === "credential");
  return (
    <main className="page">
      <h1 className="page-title">Account</h1>
      <p className="page-sub">{user.email}</p>
      <ProfileSection name={user.name} />
      <EmailSection email={user.email} />
      <PasswordSection hasPassword={hasPassword} />
      <TwoFactorSection enabled={Boolean(user.twoFactorEnabled)} hasPassword={hasPassword} />
      <PasskeysSection passkeys={passkeys.map((p) => ({ id: p.id, name: p.name ?? "Passkey", createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : null }))} />
      <SessionsSection
        currentToken={session.token}
        sessions={sessions.map((s) => ({
          token: s.token,
          userAgent: s.userAgent ?? "",
          ipAddress: s.ipAddress ?? "",
          createdAt: new Date(s.createdAt).toISOString(),
        }))}
      />
    </main>
  );
}
