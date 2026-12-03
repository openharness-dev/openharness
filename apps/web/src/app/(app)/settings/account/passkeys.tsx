"use client";
import { useRouter } from "next/navigation";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";
import { LocalTime } from "@/components/local-time";

type Passkey = { id: string; name: string; createdAt: string | null };

export function PasskeysSection({ passkeys }: { passkeys: Passkey[] }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  return (
    <section className="card section">
      <h2>Passkeys</h2>
      <p>Sign in with Touch ID, Face ID, Windows Hello or a security key instead of a password.</p>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      {passkeys.length ? (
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
                    onClick={() =>
                      run(async () => {
                        const { error } = await authClient.passkey.deletePasskey({ id: p.id });
                        if (error) return errorMessage(error);
                        router.refresh();
                      })
                    }
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
          Add a passkey
        </button>
      </form>
    </section>
  );
}
