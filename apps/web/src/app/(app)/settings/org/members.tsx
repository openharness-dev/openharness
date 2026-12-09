"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient, errorMessage } from "@/lib/auth-client";
import { ROLE_HELP, ROLE_LABELS, type Role } from "@/lib/permissions";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";

type Member = { id: string; userId: string; role: Role; name: string; email: string };

export function MembersSection({
  orgId,
  members,
  meId,
  canManage,
  assignable,
  actorRole,
}: {
  orgId: string;
  members: Member[];
  meId: string;
  canManage: boolean;
  assignable: Role[];
  actorRole: Role;
}) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();
  // Roles picked here show at once; they revert if the change fails.
  const [roles, setRoles] = useState<Record<string, Role>>({});
  // Admins can't change or remove owners; nobody changes their own role here.
  const editable = (m: Member) => canManage && m.userId !== meId && (m.role !== "owner" || actorRole === "owner");

  return (
    <section className="card section">
      {dialog}
      <h2>Members</h2>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <div className="table-card">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id}>
                <td>
                  {m.name} {m.userId === meId ? <span className="pill muted">You</span> : null}
                </td>
                <td className="muted">{m.email}</td>
                <td>
                  {editable(m) ? (
                    <select
                      aria-label={`Role for ${m.email}`}
                      value={roles[m.id] ?? m.role}
                      disabled={pending}
                      onChange={(e) => {
                        const role = e.target.value as Role;
                        setRoles((r) => ({ ...r, [m.id]: role }));
                        run(async () => {
                          const { error } = await authClient.organization.updateMemberRole({ organizationId: orgId, memberId: m.id, role });
                          if (error) {
                            setRoles((r) => {
                              const next = { ...r };
                              delete next[m.id];
                              return next;
                            });
                            return errorMessage(error);
                          }
                          router.refresh();
                        }, `${m.name || m.email} is now ${ROLE_LABELS[role]}.`);
                      }}
                    >
                      {Array.from(new Set([m.role, ...assignable])).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    ROLE_LABELS[m.role]
                  )}
                </td>
                <td className="actions">
                  {editable(m) ? (
                    <button
                      type="button"
                      className="btn danger small"
                      disabled={pending}
                      onClick={async () => {
                        const ok = await confirm({
                          title: `Remove ${m.name || m.email}?`,
                          body: <p>{m.email} loses access to this organization at once. You can invite them again later.</p>,
                          confirmLabel: "Remove member",
                          danger: true,
                        });
                        if (!ok) return;
                        run(async () => {
                          const { error } = await authClient.organization.removeMember({ organizationId: orgId, memberIdOrEmail: m.id });
                          if (error) return errorMessage(error);
                          router.refresh();
                        }, `${m.email} was removed.`);
                      }}
                    >
                      Remove
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Invite = { id: string; email: string; role: string; expiresAt: string };

export function InviteSection({ orgId, invites, assignable }: { orgId: string; invites: Invite[]; assignable: Role[] }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const [role, setRole] = useState<Role>(assignable.includes("developer") ? "developer" : assignable[0]);
  return (
    <section className="card section">
      <h2>Invite people</h2>
      <p>They get an email with a link that works for 7 days, only for that email address.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          const email = String(f.get("email")).trim();
          const role = String(f.get("role")) as Role;
          run(async () => {
            const { error } = await authClient.organization.inviteMember({ organizationId: orgId, email, role, resend: true });
            if (error) return errorMessage(error);
            form.reset();
            router.refresh();
          }, `Invitation sent to ${email}.`);
        }}
      >
        <Alert>{error}</Alert>
        <Alert kind="ok">{done}</Alert>
        <div className="form-row">
          <Field label="Email" name="email" type="email" required />
          <label className="field">
            <span>Role</span>
            <select name="role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {assignable.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" disabled={pending}>
            {pending ? "Sending…" : "Send invite"}
          </button>
        </div>
        {role ? <p className="muted small role-help">{ROLE_HELP[role]}</p> : null}
      </form>
      {invites.length ? (
        <div className="table-card">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Pending</th>
                <th scope="col">Role</th>
                <th scope="col">Expires</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {invites.map((i) => (
                <tr key={i.id}>
                  <td>{i.email}</td>
                  <td>{ROLE_LABELS[i.role as Role] ?? i.role}</td>
                  <td className="muted">
                    <LocalTime iso={i.expiresAt} dateOnly />
                  </td>
                  <td className="actions">
                    <button
                      type="button"
                      className="btn secondary small"
                      disabled={pending}
                      onClick={() =>
                        run(async () => {
                          const { error } = await authClient.organization.cancelInvitation({ invitationId: i.id });
                          if (error) return errorMessage(error);
                          router.refresh();
                        })
                      }
                    >
                      Cancel
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
