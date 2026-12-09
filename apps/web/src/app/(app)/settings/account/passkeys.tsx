"use client";
import { useRouter } from "next/navigation";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";

type Passkey = { id: string; name: string; createdAt: string | null };

export function PasskeysSection({ passkeys }: { passkeys: Passkey[] }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();
  return (
    <section className="card section">
      {dialog}
      <h2>Passkeys</h2>
      <p>Sign in with Touch ID, Face ID, Windows Hello or a security key instead of a password.</p>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      {passkeys.length ? (
        <div className="table-card">
        <table className="table">
          <tbody>
            {passkeys.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td className="muted">{p.createdAt ? (
                    <>
                      Added <LocalTime iso={p.createdAt} dateOnly />
                    </>
                  ) : null}</td>
                <td className="actions">
                  <button
                    type="button"
                    className="btn danger small"
                    disabled={pending}
                    onClick={async () => {
                      const ok = await confirm({
                        title: `Remove "${p.name}"?`,
                        body: (
                          <p>
                            You won&apos;t be able to sign in with it any more.
                            {passkeys.length === 1 ? " It's your only passkey, so make sure you can still sign in another way." : ""}
                          </p>
                        ),
                        confirmLabel: "Remove passkey",
                        danger: true,
                      });
                      if (!ok) return;
                      run(async () => {
                        const { error } = await authClient.passkey.deletePasskey({ id: p.id });
                        if (error) return errorMessage(error);
                        router.refresh();
                      }, "Passkey removed.");
                    }}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
      <form
        className="form-row mt"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const name = String(new FormData(form).get("name")).trim() || "Passkey";
          run(async () => {
            const res = await authClient.passkey.addPasskey({ name });
            if (res?.error) return errorMessage(res.error);
            form.reset();
            router.refresh();
          }, "Passkey added.");
        }}
      >
        <Field label="Name" name="name" placeholder="e.g. MacBook Touch ID" maxLength={60} />
        <button className="btn secondary" disabled={pending}>
          {pending ? "Waiting for your device…" : "Add a passkey"}
        </button>
      </form>
    </section>
  );
}
