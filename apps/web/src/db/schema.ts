// One schema for the whole platform. Drizzle Kit generates the migrations in
// ../../drizzle; the Go API reads the same tables. IDs are UUIDv7 strings.
//
// Auth tables follow Better Auth's model (the export names are what its
// adapter looks up); the SQL table names are plural.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const createdAt = timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = timestamp({ withTimezone: true })
  .notNull()
  .defaultNow()
  .$onUpdate(() => new Date());

export const appSettings = pgTable("app_settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

// ------------------------------------------------------------------ people

export const user = pgTable("users", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  twoFactorEnabled: boolean().default(false),
  createdAt,
  updatedAt,
});

export const session = pgTable(
  "sessions",
  {
    id: text().primaryKey(),
    token: text().notNull().unique(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    activeOrganizationId: text(),
    createdAt,
    updatedAt,
  },
  (t) => [index().on(t.userId)],
);

export const account = pgTable(
  "accounts",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    createdAt,
    updatedAt,
  },
  (t) => [index().on(t.userId)],
);

export const verification = pgTable(
  "verifications",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt,
    updatedAt,
  },
  (t) => [index().on(t.identifier)],
);

export const twoFactor = pgTable(
  "two_factors",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    verified: boolean().default(true),
    failedVerificationCount: integer().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.userId), index().on(t.secret)],
);

export const passkey = pgTable(
  "passkeys",
  {
    id: text().primaryKey(),
    name: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    publicKey: text().notNull(),
    credentialID: text("credential_id").notNull(),
    counter: integer().notNull(),
    deviceType: text().notNull(),
    backedUp: boolean().notNull(),
    transports: text(),
    aaguid: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow(),
  },
  (t) => [index().on(t.userId), index().on(t.credentialID)],
);

// Signing keys for the API tokens (private keys encrypted with BETTER_AUTH_SECRET).
export const jwks = pgTable("jwks", {
  id: text().primaryKey(),
  publicKey: text().notNull(),
  privateKey: text().notNull(),
  alg: text(),
  crv: text(),
  createdAt,
  expiresAt: timestamp({ withTimezone: true }),
});

// ------------------------------------------------------------ organisations

export const organization = pgTable("organizations", {
  id: text().primaryKey(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  logo: text(),
  metadata: text(),
  createdAt,
});

export const member = pgTable(
  "members",
  {
    id: text().primaryKey(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text().notNull(),
    createdAt,
  },
  (t) => [uniqueIndex().on(t.organizationId, t.userId), index().on(t.userId)],
);

export const invitation = pgTable(
  "invitations",
  {
    id: text().primaryKey(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    email: text().notNull(),
    role: text(),
    status: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    inviterId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt,
  },
  (t) => [index().on(t.organizationId), index().on(t.email)],
);

// ------------------------------------------------------------------ audit

// Append-only. Row-level security (migration 0002) limits every read and
// write to the org in the transaction's app.org_id setting. No foreign key on
// org_id: audit history outlives a deleted org.
export const auditEvents = pgTable(
  "audit_events",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    actorId: text(),
    action: text().notNull(),
    resource: text().notNull(),
    summary: text(),
    ip: text(),
    userAgent: text(),
    at: timestamp({ withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => [index().on(t.orgId, t.at.desc())],
);

// --------------------------------------------------------------- harnesses
//
// A harness is a named agent spec owned by an org. The draft is what the
// builder edits (autosaved; draft_revision catches two people editing at
// once). Versions are immutable snapshots; environments point at versions.
// All three carry org_id and sit under row-level security (migration 0005).
// References are composite (id, org_id): foreign-key checks ignore RLS, so
// this is what stops a row in one org from pointing at another org's data.
// The Go API (services/api) owns reads and writes.

export const harnesses = pgTable(
  "harnesses",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    name: text().notNull(),
    description: text().notNull().default(""),
    draftSpec: jsonb().notNull(),
    draftRevision: integer().notNull().default(1),
    draftUpdatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    draftUpdatedBy: text(),
    createdBy: text(),
    createdAt,
    // Soft delete; hard delete after 30 days (a later job).
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique().on(t.id, t.orgId),
    index().on(t.orgId, t.draftUpdatedAt.desc()),
    uniqueIndex("harnesses_org_name_live").on(t.orgId, sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`),
  ],
);

export const harnessVersions = pgTable(
  "harness_versions",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    harnessId: text().notNull(),
    number: integer().notNull(),
    spec: jsonb().notNull(),
    specSha256: text().notNull(),
    message: text().notNull().default(""),
    createdBy: text(),
    createdAt,
  },
  (t) => [
    uniqueIndex().on(t.harnessId, t.number),
    unique().on(t.id, t.harnessId, t.orgId),
    foreignKey({ columns: [t.harnessId, t.orgId], foreignColumns: [harnesses.id, harnesses.orgId] }).onDelete("cascade"),
  ],
);

export const harnessEnvironments = pgTable(
  "harness_environments",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    harnessId: text().notNull(),
    name: text().notNull(),
    versionId: text().notNull(),
    updatedBy: text(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex().on(t.harnessId, t.name),
    foreignKey({ columns: [t.harnessId, t.orgId], foreignColumns: [harnesses.id, harnesses.orgId] }).onDelete("cascade"),
    // The version must belong to this same harness (and org).
    foreignKey({
      columns: [t.versionId, t.harnessId, t.orgId],
      foreignColumns: [harnessVersions.id, harnessVersions.harnessId, harnessVersions.orgId],
    }),
    check("harness_environments_name", sql`${t.name} in ('dev', 'staging', 'production')`),
  ],
);

// ------------------------------------------------------------------ builds
//
// One row per build of a saved version for a target. The artifact itself is
// cached by the build service under artifact_key and signed (minisign); the
// row records who built what, its SHA-256 and signature. Rows are immutable
// and tenant-scoped (migration 0007).
export const builds = pgTable(
  "builds",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    harnessId: text().notNull(),
    // Null for a build of the draft (from the editor's Build step).
    versionId: text(),
    versionNumber: integer(),
    os: text().notNull(),
    arch: text().notNull(),
    docker: boolean().notNull().default(false),
    artifactKey: text().notNull(),
    filename: text().notNull(),
    sha256: text().notNull(),
    size: bigint({ mode: "number" }).notNull(),
    signature: text().notNull(),
    buildMs: integer().notNull().default(0),
    createdBy: text(),
    createdAt,
  },
  (t) => [
    index().on(t.harnessId, t.createdAt.desc()),
    // Download quota: distinct harnesses with builds per org.
    index().on(t.orgId, t.harnessId),
    foreignKey({ columns: [t.harnessId, t.orgId], foreignColumns: [harnesses.id, harnesses.orgId] }).onDelete("cascade"),
    foreignKey({
      columns: [t.versionId, t.harnessId, t.orgId],
      foreignColumns: [harnessVersions.id, harnessVersions.harnessId, harnessVersions.orgId],
    }).onDelete("cascade"),
  ],
);

// ------------------------------------------------------------------ cloud deploys
//
// A connection is an org's link to a cloud account: a role in their account
// that trusts tokens from our OIDC issuer for exactly this connection
// (subject org:<org>:connection:<id>). No cloud keys are stored.
export const cloudConnections = pgTable(
  "cloud_connections",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    provider: text().notNull().default("aws"),
    name: text().notNull(),
    accountId: text().notNull(),
    defaultRegion: text().notNull(),
    roleArn: text(),
    status: text().notNull().default("pending"),
    lastCheckedAt: timestamp({ withTimezone: true }),
    lastError: text(),
    createdBy: text(),
    createdAt,
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique().on(t.id, t.orgId),
    uniqueIndex("cloud_connections_org_name_live").on(t.orgId, sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`),
    check("cloud_connections_provider", sql`${t.provider} in ('aws')`),
    check("cloud_connections_status", sql`${t.status} in ('pending', 'verified', 'failed')`),
  ],
);

// A deployment runs one harness environment's version in a connected cloud
// account. The worker drives status through the deploy state machine.
export const deployments = pgTable(
  "deployments",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    harnessId: text().notNull(),
    environment: text().notNull(),
    versionId: text().notNull(),
    versionNumber: integer().notNull(),
    connectionId: text().notNull(),
    region: text().notNull(),
    instanceType: text().notNull(),
    // DNS label under run.openharness.tech; unique among live deployments.
    slug: text().notNull(),
    status: text().notNull().default("pending"),
    statusMessage: text().notNull().default(""),
    endpointUrl: text(),
    lastHeartbeatAt: timestamp({ withTimezone: true }),
    lastHeartbeat: jsonb(),
    // What the worker created: instance id, public IP, the two secrets'
    // ARNs and names, and the env vars the customer must fill in.
    outputs: jsonb(),
    createdBy: text(),
    createdAt,
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.id, t.orgId),
    index().on(t.orgId, t.createdAt.desc()),
    uniqueIndex("deployments_slug_live").on(t.slug).where(sql`${t.status} <> 'destroyed'`),
    foreignKey({ columns: [t.harnessId, t.orgId], foreignColumns: [harnesses.id, harnesses.orgId] }),
    foreignKey({
      columns: [t.versionId, t.harnessId, t.orgId],
      foreignColumns: [harnessVersions.id, harnessVersions.harnessId, harnessVersions.orgId],
    }),
    foreignKey({ columns: [t.connectionId, t.orgId], foreignColumns: [cloudConnections.id, cloudConnections.orgId] }),
    check("deployments_environment", sql`${t.environment} in ('dev', 'staging', 'production')`),
    check(
      "deployments_status",
      sql`${t.status} in ('pending', 'provisioning', 'active', 'failed', 'destroying', 'destroyed')`,
    ),
  ],
);

// Append-only timeline per deployment (created, provisioning steps, active,
// failures, key changes, destroy).
export const deploymentEvents = pgTable(
  "deployment_events",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    deploymentId: text().notNull(),
    kind: text().notNull(),
    message: text().notNull().default(""),
    actorId: text(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.deploymentId, t.at.desc()),
    foreignKey({ columns: [t.deploymentId, t.orgId], foreignColumns: [deployments.id, deployments.orgId] }).onDelete("cascade"),
  ],
);

// API keys for a deployment's endpoint. Only the SHA-256 is kept; the key is
// shown once. The deployment's secret carries the hashes (sha256:<hex>).
export const endpointKeys = pgTable(
  "endpoint_keys",
  {
    id: text().primaryKey(),
    orgId: text().notNull(),
    deploymentId: text().notNull(),
    label: text().notNull(),
    prefix: text().notNull(),
    keyHash: text().notNull().unique(),
    createdBy: text(),
    createdAt,
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.deploymentId),
    foreignKey({ columns: [t.deploymentId, t.orgId], foreignColumns: [deployments.id, deployments.orgId] }).onDelete("cascade"),
  ],
);

// Heartbeat counters summed per deployment per UTC day.
export const usageDaily = pgTable(
  "usage_daily",
  {
    orgId: text().notNull(),
    deploymentId: text().notNull(),
    day: date().notNull(),
    requests: bigint({ mode: "number" }).notNull().default(0),
    errors: bigint({ mode: "number" }).notNull().default(0),
    tokensIn: bigint({ mode: "number" }).notNull().default(0),
    tokensOut: bigint({ mode: "number" }).notNull().default(0),
    // Counts per latency bucket; bounds in the heartbeat (runtime/heartbeat.go).
    latencyMs: bigint({ mode: "number" }).array().notNull().default(sql`'{}'`),
  },
  (t) => [
    primaryKey({ columns: [t.deploymentId, t.day] }),
    foreignKey({ columns: [t.deploymentId, t.orgId], foreignColumns: [deployments.id, deployments.orgId] }).onDelete("cascade"),
  ],
);

// Maps a deployment token's hash to its deployment, so a heartbeat can be
// placed in the right org before any tenant query runs. Not a tenant table:
// no RLS, and the tenant role has no access. Holds no tenant data.
export const deploymentTokens = pgTable("deployment_tokens", {
  tokenHash: text().primaryKey(),
  orgId: text().notNull(),
  deploymentId: text().notNull(),
  createdAt,
});
