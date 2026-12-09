/** Audit events as the API returns them, and how each action reads. */
export type AuditEvent = {
  id: string;
  action: string;
  resource: string;
  summary: string | null;
  actorName: string | null;
  ip: string | null;
  at: string;
};

export const AUDIT_ACTIONS: Record<string, string> = {
  "org.create": "Created the organization",
  "org.update": "Updated the organization",
  "invitation.create": "Invited",
  "invitation.cancel": "Cancelled an invitation for",
  "invitation.accept": "Accepted an invitation:",
  "member.role": "Changed a role:",
  "member.remove": "Removed a member",
  "harness.create": "Created harness",
  "harness.update": "Updated a harness:",
  "harness.delete": "Deleted harness",
  "version.create": "Saved version",
  "version.restore": "Restored",
  "environment.promote": "Promoted",
};

export function describeAudit(e: Pick<AuditEvent, "action" | "summary">): string {
  return `${AUDIT_ACTIONS[e.action] ?? e.action} ${e.summary ?? ""}`.trim();
}
