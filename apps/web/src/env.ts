import "server-only";
import { z } from "zod";

// Server-side configuration, validated once at first use (never at build
// time). Nothing here is exposed to the browser: there are deliberately no
// NEXT_PUBLIC_ variables; the few public values (Turnstile site key, enabled
// sign-in methods) are passed to client components as props.
const optional = z.string().min(1).optional();

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    API_INTERNAL_URL: z.url().default("http://api:8080"),
    // The app's public URL (https://app.openharness.tech): accounts, auth
    // callbacks, emails, passkeys. Required in production.
    SITE_URL: z.url().optional(),
    DATABASE_URL: z.string().min(1).optional(),
    // Signs sessions and encrypts the JWT signing keys. 32+ random bytes.
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
    // Email delivery, e.g. smtps://user:pass@smtp.example.com:465. When unset,
    // emails are written to the server log (development only).
    SMTP_URL: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(3).default("OpenHarness <no-reply@openharness.tech>"),
    GITHUB_CLIENT_ID: optional,
    GITHUB_CLIENT_SECRET: optional,
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    TURNSTILE_SITE_KEY: optional,
    TURNSTILE_SECRET_KEY: optional,
    // GA4 Measurement ID; anything else is ignored so the env var cannot inject markup.
    OPENHARNESS_GA_ID: z
      .string()
      .regex(/^G-[A-Z0-9]{4,16}$/)
      .optional()
      .catch(undefined),
    GIT_COMMIT: z.string().default("unknown"),
  })
  .superRefine((v, ctx) => {
    if (v.NODE_ENV !== "production") return;
    for (const key of ["SITE_URL", "DATABASE_URL", "BETTER_AUTH_SECRET", "SMTP_URL"] as const) {
      if (!v[key]) ctx.addIssue({ code: "custom", path: [key], message: "required in production" });
    }
  });

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    // Compose passes unset variables through as empty strings (`${VAR:-}`);
    // treat those as unset so defaults and optional fields apply.
    const input = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ""));
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new Error(`Invalid environment: ${z.prettifyError(parsed.error)}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** The app's own origin, e.g. https://app.openharness.tech. */
export function siteUrl(): string {
  return (env().SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

/** Sign-in methods and public keys the browser may know about. */
export function publicAuthConfig() {
  const e = env();
  return {
    github: Boolean(e.GITHUB_CLIENT_ID && e.GITHUB_CLIENT_SECRET),
    google: Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET),
    turnstileSiteKey: e.TURNSTILE_SECRET_KEY ? e.TURNSTILE_SITE_KEY : undefined,
  };
}
export type PublicAuthConfig = ReturnType<typeof publicAuthConfig>;
