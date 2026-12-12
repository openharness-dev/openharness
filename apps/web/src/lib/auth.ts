import "server-only";
import { APIError, betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createEmailVerificationToken } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { captcha, haveIBeenPwned, jwt, organization, twoFactor } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { env, siteUrl } from "@/env";
import { recordAudit } from "@/lib/audit";
import { sendEmail, emailTemplates } from "@/lib/email";
import { ac, roles, isRole } from "@/lib/permissions";
import { uuidv7 } from "@/lib/ids";

export const API_AUDIENCE = "openharness-api";
const DAY = 24 * 60 * 60;

async function roleOf(orgId: string, userId: string) {
  const [row] = await db()
    .select({ role: schema.member.role })
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, orgId), eq(schema.member.userId, userId)))
    .limit(1);
  return row?.role;
}

async function ownerCount(orgId: string) {
  const rows = await db()
    .select({ id: schema.member.id })
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, orgId), eq(schema.member.role, "owner")));
  return rows.length;
}

function createAuth() {
  const e = env();
  const site = siteUrl();
  const host = new URL(site).hostname;

  const options = {
    appName: "OpenHarness",
    baseURL: site,
    secret: e.BETTER_AUTH_SECRET,
    trustedOrigins: [site],
    database: drizzleAdapter(db(), { provider: "pg", schema, usePlural: false }),
    advanced: {
      database: { generateId: () => uuidv7() },
      useSecureCookies: site.startsWith("https://"),
      // src/proxy.ts and the auth route handler set this from the last
      // X-Forwarded-For hop (the one Coolify's proxy appended), overwriting
      // anything the client sent, so rate limits cannot be dodged.
      ipAddress: { ipAddressHeaders: ["x-client-ip"] },
    },
    session: {
      expiresIn: 14 * DAY,
      updateAge: 30 * 60,
      freshAge: 60 * 60,
      // Keep the session in a signed cookie for 5 minutes, so most requests
      // don't read it from the database. A session revoked elsewhere (sign
      // out, "sign out other devices") stops working within those 5 minutes.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60 * 60, max: 5 },
        "/request-password-reset": { window: 60 * 60, max: 3 },
        "/send-verification-email": { window: 60 * 60, max: 3 },
        "/two-factor/verify-totp": { window: 60, max: 5 },
        "/two-factor/verify-backup-code": { window: 60, max: 5 },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({ to: user.email, ...emailTemplates.resetPassword(url) });
      },
      // Signing up with an address that already has an account shows the same
      // "check your inbox" screen, so the form can't reveal who has an account.
      // The owner gets the email instead: a fresh verification link if the
      // account was never verified, otherwise a sign-in reminder.
      onExistingUserSignUp: async ({ user }) => {
        if (!user.emailVerified) {
          // Signed with the auth context's secret, like the sign-up link.
          const ctx = await auth().$context;
          const token = await createEmailVerificationToken(ctx.secret, user.email, undefined, DAY, { userId: user.id });
          const url = `${ctx.baseURL}/verify-email?token=${token}&callbackURL=${encodeURIComponent("/")}`;
          await sendEmail({ to: user.email, ...emailTemplates.verifyEmail(url) });
          return;
        }
        await sendEmail({ to: user.email, ...emailTemplates.existingAccount(`${site}/sign-in`, `${site}/forgot-password`) });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // An unverified account that signs in with the right password gets a
      // fresh link (signing up again with the same address sends nothing).
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: DAY,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail({ to: user.email, ...emailTemplates.verifyEmail(url) });
      },
    },
    user: {
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          await sendEmail({ to: user.email, ...emailTemplates.changeEmail(newEmail, url) });
        },
      },
    },
    socialProviders: {
      ...(e.GITHUB_CLIENT_ID && e.GITHUB_CLIENT_SECRET
        ? { github: { clientId: e.GITHUB_CLIENT_ID, clientSecret: e.GITHUB_CLIENT_SECRET } }
        : {}),
      ...(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET
        ? { google: { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET } }
        : {}),
    },
    account: {
      // Link a GitHub or Google sign-in to an existing account only when the
      // provider has verified the same email address.
      accountLinking: { enabled: true, trustedProviders: ["github", "google"] },
    },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "owner",
        // Unverified accounts cannot create orgs (or, later, connect clouds).
        allowUserToCreateOrganization: (user) => Boolean(user.emailVerified),
        organizationLimit: 20,
        membershipLimit: 100,
        invitationExpiresIn: 7 * DAY,
        invitationLimit: 50,
        cancelPendingInvitationsOnReInvite: true,
        requireEmailVerificationOnInvitation: true,
        sendInvitationEmail: async (data) => {
          const url = `${site}/invite/${data.id}`;
          await sendEmail({
            to: data.email,
            ...emailTemplates.invitation({
              orgName: data.organization.name,
              inviter: data.inviter.user.name || data.inviter.user.email,
              role: data.role,
              url,
            }),
          });
        },
        organizationHooks: {
          // Only owners can create, promote to, demote from or remove owners,
          // and an org always keeps at least one owner.
          beforeUpdateMemberRole: async ({ member, newRole, user, organization }) => {
            const touchesOwner = member.role === "owner" || newRole === "owner";
            if (touchesOwner && (await roleOf(organization.id, user.id)) !== "owner") {
              throw new APIError("FORBIDDEN", { message: "Only owners can change an owner's role." });
            }
            if (!isRole(newRole)) throw new APIError("BAD_REQUEST", { message: "Unknown role." });
            if (member.role === "owner" && newRole !== "owner" && (await ownerCount(organization.id)) < 2) {
              throw new APIError("BAD_REQUEST", { message: "An organization needs at least one owner." });
            }
          },
          beforeRemoveMember: async ({ member, user, organization }) => {
            if (member.role === "owner" && (await roleOf(organization.id, user.id)) !== "owner") {
              throw new APIError("FORBIDDEN", { message: "Only owners can remove an owner." });
            }
            if (member.role === "owner" && (await ownerCount(organization.id)) < 2) {
              throw new APIError("BAD_REQUEST", { message: "An organization needs at least one owner." });
            }
          },
          beforeCreateInvitation: async ({ invitation, inviter, organization }) => {
            if (invitation.role === "owner" && (await roleOf(organization.id, inviter.id)) !== "owner") {
              throw new APIError("FORBIDDEN", { message: "Only owners can invite owners." });
            }
          },
          afterCreateOrganization: async ({ organization, user }) => {
            await recordAudit({ orgId: organization.id, actorId: user.id, action: "org.create", resource: `org:${organization.slug}` });
          },
          afterUpdateOrganization: async ({ organization, user }) => {
            if (organization) {
              await recordAudit({ orgId: organization.id, actorId: user.id, action: "org.update", resource: `org:${organization.slug}` });
            }
          },
          afterCreateInvitation: async ({ invitation, inviter, organization }) => {
            await recordAudit({
              orgId: organization.id,
              actorId: inviter.id,
              action: "invitation.create",
              resource: `invitation:${invitation.id}`,
              summary: `${invitation.email} as ${invitation.role}`,
            });
          },
          afterCancelInvitation: async ({ invitation, cancelledBy, organization }) => {
            await recordAudit({
              orgId: organization.id,
              actorId: cancelledBy.id,
              action: "invitation.cancel",
              resource: `invitation:${invitation.id}`,
              summary: invitation.email,
            });
          },
          afterAcceptInvitation: async ({ invitation, member, user, organization }) => {
            await recordAudit({
              orgId: organization.id,
              actorId: user.id,
              action: "invitation.accept",
              resource: `member:${member.id}`,
              summary: `${user.email} joined as ${invitation.role}`,
            });
          },
          afterUpdateMemberRole: async ({ member, previousRole, user, organization }) => {
            await recordAudit({
              orgId: organization.id,
              actorId: user.id,
              action: "member.role",
              resource: `member:${member.id}`,
              summary: `${previousRole} → ${member.role}`,
            });
          },
          afterRemoveMember: async ({ member, user, organization }) => {
            await recordAudit({
              orgId: organization.id,
              actorId: user.id,
              action: "member.remove",
              resource: `member:${member.id}`,
              summary: user.id === member.userId ? "left the organization" : undefined,
            });
          },
        },
      }),
      twoFactor({ issuer: "OpenHarness", backupCodeOptions: { amount: 10, length: 10 } }),
      passkey({ rpID: host, rpName: "OpenHarness", origin: site }),
      // Short-lived tokens for the Go API, verified there against /api/auth/jwks.
      jwt({
        jwks: { keyPairConfig: { alg: "EdDSA", crv: "Ed25519" } },
        jwt: {
          issuer: site,
          audience: API_AUDIENCE,
          expirationTime: "5m",
          definePayload: ({ user }) => ({ email: user.email, email_verified: user.emailVerified }),
        },
      }),
      haveIBeenPwned({ customPasswordCompromisedMessage: "This password has appeared in a data breach. Choose another." }),
      ...(e.TURNSTILE_SECRET_KEY
        ? [
            captcha({
              provider: "cloudflare-turnstile",
              secretKey: e.TURNSTILE_SECRET_KEY,
              endpoints: ["/sign-up/email", "/sign-in/email", "/request-password-reset"],
            }),
          ]
        : []),
      nextCookies(),
    ],
  } satisfies BetterAuthOptions;

  return betterAuth(options);
}

type Auth = ReturnType<typeof createAuth>;
const globalForAuth = globalThis as unknown as { openharnessAuth?: Auth };

/** Built on first use, so `next build` never needs secrets or a database. */
export function auth(): Auth {
  globalForAuth.openharnessAuth ??= createAuth();
  return globalForAuth.openharnessAuth;
}
