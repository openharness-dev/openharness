"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Button,
  Select,
  SelectItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
} from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import { ROLE_HELP, ROLE_LABELS, type Role } from "@/lib/permissions";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";
import { Panel } from "@/components/carbon";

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
    <Stack gap={5}>
      {dialog}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <TableContainer title="Members">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader scope="col">Name</TableHeader>
              <TableHeader scope="col">Email</TableHeader>
              <TableHeader scope="col">Role</TableHeader>
              <TableHeader scope="col">
                <span className="cds--visually-hidden">Actions</span>
              </TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {members.map((m) => (
              <TableRow key={m.id}>
                <TableCell>
                  {m.name}{" "}
                  {m.userId === meId ? (
                    <Tag type="gray" size="sm">
                      You
                    </Tag>
                  ) : null}
                </TableCell>
                <TableCell>{m.email}</TableCell>
                <TableCell>
                  {editable(m) ? (
                    <Select
                      id={`role-${m.id}`}
                      size="sm"
                      hideLabel
                      labelText={`Role for ${m.email}`}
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
                        <SelectItem key={r} value={r} text={ROLE_LABELS[r]} />
                      ))}
                    </Select>
                  ) : (
                    ROLE_LABELS[m.role]
                  )}
                </TableCell>
                <TableCell>
                  {editable(m) ? (
                    <Button
                      type="button"
                      kind="danger--tertiary"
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
      </TableContainer>
    </Stack>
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
        <Stack gap={5}>
          <Alert>{error}</Alert>
          <Alert kind="ok">{done}</Alert>
          <Field label="Email" name="email" type="email" required />
          <Select
            id="invite-role"
            name="role"
            labelText="Role"
            helperText={role ? ROLE_HELP[role] : undefined}
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            {assignable.map((r) => (
              <SelectItem key={r} value={r} text={ROLE_LABELS[r]} />
            ))}
          </Select>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? "Sending…" : "Send invite"}
            </Button>
          </div>
        </Stack>
      </form>
      {invites.length ? (
        <TableContainer>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeader scope="col">Pending</TableHeader>
                <TableHeader scope="col">Role</TableHeader>
                <TableHeader scope="col">Expires</TableHeader>
                <TableHeader scope="col">
                  <span className="cds--visually-hidden">Actions</span>
                </TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {invites.map((i) => (
                <TableRow key={i.id}>
                  <TableCell>{i.email}</TableCell>
                  <TableCell>{ROLE_LABELS[i.role as Role] ?? i.role}</TableCell>
                  <TableCell>
                    <LocalTime iso={i.expiresAt} dateOnly />
                  </TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      kind="tertiary"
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
        </TableContainer>
      ) : null}
    </Panel>
  );
}
