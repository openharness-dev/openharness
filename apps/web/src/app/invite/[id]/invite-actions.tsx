"use client";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, useAction } from "@/components/form";
import { switchOrg } from "../../(app)/actions";

export function InviteActions({ id }: { id: string }) {
  const { pending, error, run } = useAction();
  return (
    <div className="form">
      <Alert>{error}</Alert>
      <button
        type="button"
        className="btn block"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const { data, error } = await authClient.organization.acceptInvitation({ invitationId: id });
            if (error || !data) return errorMessage(error);
            await switchOrg(data.member.organizationId);
            window.location.assign("/dashboard");
          })
        }
      >
        Accept and join
      </button>
      <button
        type="button"
        className="btn secondary block"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const { error } = await authClient.organization.rejectInvitation({ invitationId: id });
            if (error) return errorMessage(error);
            window.location.assign("/dashboard");
          })
        }
      >
        Decline
      </button>
    </div>
  );
}
