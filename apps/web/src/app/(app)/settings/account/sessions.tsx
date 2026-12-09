"use client";
import { useRouter } from "next/navigation";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, useAction, useConfirm } from "@/components/form";
import { LocalTime } from "@/components/local-time";

type Session = { token: string; userAgent: string; ipAddress: string; createdAt: string };

function device(ua: string) {
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export function SessionsSection({ sessions, currentToken }: { sessions: Session[]; currentToken: string }) {
  const router = useRouter();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();
  const others = sessions.filter((s) => s.token !== currentToken);
  return (
    <section className="card section">
      {dialog}
      <h2>Where you&apos;re signed in</h2>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <div className="table-card">
      <table className="table">
        <tbody>
          {sessions.map((s) => (
            <tr key={s.token}>
              <td>
                {device(s.userAgent)} {s.token === currentToken ? <span className="pill ok">This device</span> : null}
              </td>
              <td className="muted mono">{s.ipAddress}</td>
              <td className="muted">
                Since <LocalTime iso={s.createdAt} />
              </td>
              <td className="actions">
                {s.token !== currentToken ? (
                  <button
                    type="button"
                    className="btn secondary small"
                    disabled={pending}
                    onClick={() =>
                      run(async () => {
                        const { error } = await authClient.revokeSession({ token: s.token });
                        if (error) return errorMessage(error);
                        router.refresh();
                      }, `${device(s.userAgent)} was signed out.`)
                    }
                  >
                    Sign out
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {others.length ? (
        <div className="btn-row mt">
          <button
            type="button"
            className="btn danger"
            disabled={pending}
            onClick={async () => {
              const ok = await confirm({
                title: "Sign out everywhere else?",
                body: <p>{others.length} other {others.length === 1 ? "device is" : "devices are"} signed out at once. This one stays signed in.</p>,
                confirmLabel: "Sign out other devices",
                danger: true,
              });
              if (!ok) return;
              run(async () => {
                const { error } = await authClient.revokeOtherSessions();
                if (error) return errorMessage(error);
                router.refresh();
              }, "Every other device was signed out.");
            }}
          >
            Sign out everywhere else
          </button>
        </div>
      ) : null}
    </section>
  );
}
