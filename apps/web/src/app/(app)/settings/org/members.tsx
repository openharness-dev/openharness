"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { authClient, errorMessage } from "@/lib/auth-client";
import { ROLE_HELP, ROLE_LABELS, type Role } from "@/lib/permissions";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { Panel, TableFrame } from "@/components/page";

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
    <Panel title="Members">
      {dialog}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <TableFrame>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col">Email</TableHead>
              <TableHead scope="col">Role</TableHead>
              <TableHead scope="col">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((m) => (
              <TableRow key={m.id}>
                <TableCell>
                  {m.name}{" "}
                  {m.userId === meId ? <Badge variant="secondary">You</Badge> : null}
                </TableCell>
                <TableCell>{m.email}</TableCell>
                <TableCell>
                  {editable(m) ? (
                    <NativeSelect
                      id={`role-${m.id}`}
                      size="sm"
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
                        <NativeSelectOption key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  ) : (
                    ROLE_LABELS[m.role]
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {editable(m) ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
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
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableFrame>
    </Panel>
  );
}

type Invite = { id: string; email: string; role: string; expiresAt: string };

export function InviteSection({ orgId, invites, assignable }: { orgId: string; invites: Invite[]; assignable: Role[] }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const [role, setRole] = useState<Role>(assignable.includes("developer") ? "developer" : assignable[0]);
  return (
    <Panel title="Invite people" description="They get an email with a link that works for 7 days, only for that email address.">
      <form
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
        <div className="flex flex-col gap-4">
          <Alert>{error}</Alert>
          <Alert kind="ok">{done}</Alert>
          <Field label="Email" name="email" type="email" required />
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-role">Role</Label>
            <NativeSelect
              id="invite-role"
              name="role"
              className="w-full"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              aria-describedby={role ? "invite-role-help" : undefined}
            >
              {assignable.map((r) => (
                <NativeSelectOption key={r} value={r}>
                  {ROLE_LABELS[r]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {role ? (
              <p id="invite-role-help" className="text-xs text-muted-foreground">
                {ROLE_HELP[role]}
              </p>
            ) : null}
          </div>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? "Sending…" : "Send invite"}
            </Button>
          </div>
        </div>
      </form>
      {invites.length ? (
        <TableFrame>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Pending</TableHead>
                <TableHead scope="col">Role</TableHead>
                <TableHead scope="col">Expires</TableHead>
                <TableHead scope="col">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invites.map((i) => (
                <TableRow key={i.id}>
                  <TableCell>{i.email}</TableCell>
                  <TableCell>{ROLE_LABELS[i.role as Role] ?? i.role}</TableCell>
                  <TableCell>
                    <LocalTime iso={i.expiresAt} dateOnly />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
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
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
      ) : null}
    </Panel>
  );
}
