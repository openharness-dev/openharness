// Organisation roles and what each may do. Shared by the server (Better Auth's
// organization plugin enforces it on every org, member and invite call) and
// the browser (to hide controls a role cannot use). The Go API mirrors the
// app-level resources (harness, deployment, connection, billing, audit) in
// services/api/authz.go, and a Go test parses this file to keep the two in
// sync, so keep one `resource: ["action", ...],` per line.
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";

export const statements = {
  ...defaultStatements,
  harness: ["read", "write", "build"],
  deployment: ["read", "deploy", "deployProduction"],
  connection: ["manage"],
  billing: ["manage"],
  audit: ["read"],
} as const;

export const ac = createAccessControl(statements);

export const roles = {
  owner: ac.newRole({
    organization: ["update", "delete"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    team: ["create", "update", "delete"],
    ac: ["create", "read", "update", "delete"],
    harness: ["read", "write", "build"],
    deployment: ["read", "deploy", "deployProduction"],
    connection: ["manage"],
    billing: ["manage"],
    audit: ["read"],
  }),
  admin: ac.newRole({
    organization: ["update"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    harness: ["read", "write", "build"],
    deployment: ["read", "deploy", "deployProduction"],
    connection: ["manage"],
    audit: ["read"],
  }),
  developer: ac.newRole({
    harness: ["read", "write", "build"],
    // Production deploys need an admin's approval (Phase 2).
    deployment: ["read", "deploy"],
  }),
  viewer: ac.newRole({
    harness: ["read"],
    deployment: ["read"],
  }),
  billing: ac.newRole({
    billing: ["manage"],
  }),
};

export type Role = keyof typeof roles;

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  admin: "Admin",
  developer: "Developer",
  viewer: "Viewer",
  billing: "Billing",
};

export const ROLE_HELP: Record<Role, string> = {
  owner: "Everything, including deleting the org and transferring ownership",
  admin: "Manage members, connections and deployments; not owners",
  developer: "Build, test and deploy harnesses; production needs approval",
  viewer: "Read-only access to harnesses and deployments",
  billing: "Plan, invoices and payment details only",
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && value in roles;
}

/** The roles an actor may hand out: only owners can make other owners. */
export function assignableRoles(actor: Role): Role[] {
  if (actor === "owner") return ["owner", "admin", "developer", "viewer", "billing"];
  if (actor === "admin") return ["admin", "developer", "viewer", "billing"];
  return [];
}
