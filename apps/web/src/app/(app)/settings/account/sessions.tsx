"use client";
import { useRouter } from "next/navigation";
import { Button, Table, TableBody, TableCell, TableContainer, TableRow, Tag } from "@carbon/react";
import { Panel } from "@/components/carbon";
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
    <Panel title={<>Where you&apos;re signed in</>}>
      {dialog}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <TableContainer>
        <Table>
          <TableBody>
            {sessions.map((s) => (
              <TableRow key={s.token}>
                <TableCell>
                  {device(s.userAgent)}{" "}
                  {s.token === currentToken ? (
                    <Tag type="high-contrast" size="sm">
                      This device
                    </Tag>
                  ) : null}
                </TableCell>
                <TableCell>
                  <span className="cds--type-code-01">{s.ipAddress}</span>
                </TableCell>
                <TableCell>
                  Since <LocalTime iso={s.createdAt} />
                </TableCell>
                <TableCell>
                  {s.token !== currentToken ? (
                    <Button
                      type="button"
                      kind="tertiary"
                      size="sm"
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
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {others.length ? (
        <div>
          <Button
            type="button"
            kind="danger--tertiary"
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
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
