import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/env";

let transport: Transporter | undefined;

type Message = { to: string; subject: string; text: string };

/**
 * Sends one plain-text email through SMTP_URL. Without SMTP_URL (local
 * development only; production refuses to start), the message is logged.
 */
export async function sendEmail({ to, subject, text }: Message): Promise<void> {
  const e = env();
  if (!e.SMTP_URL) {
    console.info(JSON.stringify({ level: "info", msg: "email (not sent: SMTP_URL unset)", to, subject, text }));
    return;
  }
  transport ??= nodemailer.createTransport(e.SMTP_URL);
  // Log the outcome (recipient domain only) so a missing email can be traced.
  const domain = to.split("@").pop();
  try {
    const info = await transport.sendMail({ from: e.EMAIL_FROM, to, subject, text });
    console.info(JSON.stringify({ level: "info", msg: "email sent", to_domain: domain, subject, id: info.messageId, response: info.response }));
  } catch (err) {
    const x = err as { code?: string; responseCode?: number; response?: string; message?: string };
    console.error(JSON.stringify({ level: "error", msg: "email failed", to_domain: domain, subject, code: x.code, responseCode: x.responseCode, response: x.response ?? x.message }));
    throw err;
  }
}

const footer = "\n\nIf you didn't ask for this, you can ignore this email.\n\nOpenHarness";

export const emailTemplates = {
  verifyEmail: (url: string) => ({
    subject: "Verify your email for OpenHarness",
    text: `Confirm your email address to finish setting up your OpenHarness account:\n\n${url}\n\nThe link expires in 24 hours.${footer}`,
  }),
  resetPassword: (url: string) => ({
    subject: "Reset your OpenHarness password",
    text: `Choose a new password with this link:\n\n${url}\n\nThe link expires in 1 hour. Resetting your password signs you out everywhere.${footer}`,
  }),
  existingAccount: (signInUrl: string, resetUrl: string) => ({
    subject: "You already have an OpenHarness account",
    text: `Someone tried to create an OpenHarness account with this email address, but you already have one.\n\nSign in:\n\n${signInUrl}\n\nForgot your password? Reset it here:\n\n${resetUrl}${footer}`,
  }),
  changeEmail: (newEmail: string, url: string) => ({
    subject: "Confirm your new OpenHarness email",
    text: `Someone asked to change your OpenHarness email to ${newEmail}. Approve the change with this link:\n\n${url}${footer}`,
  }),
  invitation: (d: { orgName: string; inviter: string; role: string; url: string }) => ({
    subject: `${d.inviter} invited you to ${d.orgName} on OpenHarness`,
    text: `${d.inviter} invited you to join ${d.orgName} on OpenHarness as ${d.role}.\n\nAccept the invitation (sign in or create an account with this email address):\n\n${d.url}\n\nThe invitation expires in 7 days.${footer}`,
  }),
};
