"use client";
import { useRouter } from "next/navigation";
import { Button } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, NAVIGATING, useAction, useConfirm } from "@/components/form";
import { switchOrg } from "../../actions";

export function GeneralSection({ orgId, name }: { orgId: string; name: string }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  return (
    <section className="card section">
      <h2>Name</h2>
      <form
        className="form-row"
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
        <Field label="Organization name" name="name" defaultValue={name} required maxLength={60} />
        <Button type="submit" kind="tertiary" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </form>
      <div className="mt">
        <Alert>{error}</Alert>
        <Alert kind="ok">{done}</Alert>
      </div>
    </section>
  );
}

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

export function NewOrgSection() {
  const router = useRouter();
  const { pending, error, run } = useAction();
  return (
    <section className="card section">
      <h2>New organization</h2>
      <p>For a team or a client. You&apos;ll be its owner.</p>
      <form
        className="form-row"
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
        <Field label="Name" name="name" required maxLength={60} />
        <Field label="URL name" name="slug" placeholder="acme" maxLength={40} hint="Lowercase letters, numbers and dashes." />
        <Button type="submit" kind="tertiary" disabled={pending}>
          {pending ? "Creating…" : "Create"}
        </Button>
      </form>
      <div className="mt">
        <Alert>{error}</Alert>
      </div>
    </section>
  );
}

export function LeaveSection({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { pending, error, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <section className="card section danger-zone">
      {dialog}
      <h2>Leave {orgName}</h2>
      <p>You&apos;ll lose access until someone invites you again. The last owner can&apos;t leave.</p>
      <Alert>{error}</Alert>
      <Button
        type="button"
        kind="danger--tertiary"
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
    </section>
  );
}
