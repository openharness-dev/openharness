"use client";
import { Button } from "@carbon/react";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, NAVIGATING, useAction } from "@/components/form";
import { switchOrg } from "../../(app)/actions";

export function InviteActions({ id }: { id: string }) {
  const { pending, error, run } = useAction();
  return (
    <div className="form">
      <Alert>{error}</Alert>
      <Button
        type="button"
        className="block"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const { data, error } = await authClient.organization.acceptInvitation({ invitationId: id });
            if (error || !data) return errorMessage(error);
            const err = await switchOrg(data.member.organizationId);
            if (err) return `You joined, but we couldn't switch to the organization: ${err} Open it from the sidebar.`;
            window.location.assign("/dashboard");
            return NAVIGATING;
          })
        }
      >
        {pending ? "Joining…" : "Accept and join"}
      </Button>
      <Button
        type="button"
        kind="tertiary"
        className="block"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const { error } = await authClient.organization.rejectInvitation({ invitationId: id });
            if (error) return errorMessage(error);
            window.location.assign("/dashboard");
            return NAVIGATING;
          })
        }
      >
        Decline
      </Button>
    </div>
  );
}
