"use client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/page";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, NAVIGATING, useAction, useConfirm } from "@/components/form";
import { switchOrg } from "../../actions";

export function GeneralSection({ orgId, name }: { orgId: string; name: string }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  return (
    <Panel title="Name">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get("name")).trim();
          run(async () => {
            const { error } = await authClient.organization.update({ organizationId: orgId, data: { name: value } });
            if (error) return errorMessage(error);
            router.refresh();
          }, "Saved.");
        }}
      >
        <div className="flex flex-col gap-4">
          <Field label="Organization name" name="name" defaultValue={name} required maxLength={60} />
          <div>
            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </form>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
    </Panel>
  );
}

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function NewOrgSection() {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <Panel title="New organization" description="For a team or a client. You'll be its owner.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const name = String(f.get("name")).trim();
          const slug = slugify(String(f.get("slug")).trim() || name);
          run(async () => {
            if (slug.length < 3) return "Choose a URL name with at least 3 letters or numbers.";
            const { data, error } = await authClient.organization.create({ name, slug });
            if (error || !data) return errorMessage(error);
            const err = await switchOrg(data.id);
            if (err) return err;
            router.push("/settings/org");
            router.refresh();
          });
        }}
      >
        <div className="flex flex-col gap-4">
          <Field label="Name" name="name" required maxLength={60} />
          <Field
            label="URL name"
            name="slug"
            placeholder="acme"
            maxLength={40}
            hint="Lowercase letters, numbers and dashes."
          />
          <div>
            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? "Creating…" : "Create"}
            </Button>
          </div>
        </div>
      </form>
      <Alert>{error}</Alert>
    </Panel>
  );
}

export function LeaveSection({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { pending, error, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <Panel
      title={<>Leave {orgName}</>}
      description="You'll lose access until someone invites you again. The last owner can't leave."
    >
      {dialog}
      <Alert>{error}</Alert>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={async () => {
            const ok = await confirm({
              title: `Leave ${orgName}?`,
              body: <p>You lose access to its harnesses and deployments until someone invites you again.</p>,
              confirmLabel: "Leave organization",
              danger: true,
            });
            if (!ok) return;
            run(async () => {
              const { error } = await authClient.organization.leave({ organizationId: orgId });
              if (error) return errorMessage(error);
              window.location.assign("/dashboard");
              return NAVIGATING;
            });
          }}
        >
          {pending ? "Leaving…" : "Leave organization"}
        </Button>
      </div>
    </Panel>
  );
}
