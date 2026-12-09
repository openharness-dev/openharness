"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import QRCode from "qrcode";
import { Button, CodeSnippet, Stack, Tag } from "@carbon/react";
import { Panel } from "@/components/carbon";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction, useConfirm } from "@/components/form";

type Setup = { qr: string; secret: string; backupCodes: string[] };

export function TwoFactorSection({ enabled, hasPassword }: { enabled: boolean; hasPassword: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const { pending, error, done, run } = useAction();
  const { confirm, dialog } = useConfirm();

  if (!hasPassword) {
    return (
      <Panel
        title="Two-factor authentication"
        description="Set a password first (see above); two-factor protects password sign-in."
      />
    );
  }

  return (
    <Panel
      title={
        <>
          Two-factor authentication{" "}
          <Tag type={enabled ? "high-contrast" : "gray"} size="sm">
            {enabled ? "On" : "Off"}
          </Tag>
        </>
      }
      description="A code from an authenticator app (1Password, Google Authenticator, Authy) on every password sign-in."
    >
      {dialog}
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>

      {codes ? <BackupCodes codes={codes} onDone={() => setCodes(undefined)} /> : null}

      {!enabled && !setup ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const password = String(new FormData(e.currentTarget).get("password"));
            run(async () => {
              const { data, error } = await authClient.twoFactor.enable({ password });
              if (error || !data) return errorMessage(error);
              if (data.method !== "totp") return "Unexpected two-factor method.";
              const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
              const svg = await QRCode.toString(data.totpURI, { type: "svg", margin: 0 });
              setSetup({ qr: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, secret, backupCodes: data.backupCodes });
            });
          }}
        >
          <Stack gap={5}>
            <Field label="Confirm your password" name="password" type="password" required autoComplete="current-password" />
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? "Setting up…" : "Set up two-factor"}
              </Button>
            </div>
          </Stack>
        </form>
      ) : null}

      {setup ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const code = String(new FormData(e.currentTarget).get("code")).replace(/\s+/g, "");
            run(async () => {
              const { error } = await authClient.twoFactor.verifyTotp({ code });
              if (error) return errorMessage(error);
              setCodes(setup.backupCodes);
              setSetup(undefined);
              router.refresh();
            }, "Two-factor is on.");
          }}
        >
          <Stack gap={5}>
            <p className="cds--type-body-long-01">1. Scan this with your authenticator app, or enter the key by hand.</p>
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setup.qr} width={176} height={176} alt="QR code for your authenticator app" />
            </div>
            <CodeSnippet type="single" feedback="Copied">
              {setup.secret}
            </CodeSnippet>
            <p className="cds--type-body-long-01">2. Enter the 6-digit code it shows.</p>
            <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus />
            <Stack orientation="horizontal" gap={3}>
              <Button type="submit" disabled={pending}>
                {pending ? "Checking…" : "Turn on"}
              </Button>
              <Button type="button" kind="tertiary" onClick={() => setSetup(undefined)}>
                Cancel
              </Button>
            </Stack>
          </Stack>
        </form>
      ) : null}

      {enabled ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const password = String(f.get("password"));
            const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
            const go = () =>
              run(async () => {
              if (action === "codes") {
                const { data, error } = await authClient.twoFactor.generateBackupCodes({ password });
                if (error || !data) return errorMessage(error);
                setCodes(data.backupCodes);
                return;
              }
              const { error } = await authClient.twoFactor.disable({ password });
              if (error) return errorMessage(error);
              router.refresh();
            });
            if (action !== "disable") return void go();
            void confirm({
              title: "Turn off two-factor?",
              body: <p>Signing in with your password will no longer ask for a code. Your backup codes stop working.</p>,
              confirmLabel: "Turn off two-factor",
              danger: true,
            }).then((ok) => {
              if (ok) void go();
            });
          }}
        >
          <Stack gap={5}>
            <Field label="Confirm your password" name="password" type="password" required autoComplete="current-password" />
            <Stack orientation="horizontal" gap={3}>
              <Button type="submit" kind="tertiary" name="action" value="codes" disabled={pending}>
                New backup codes
              </Button>
              <Button type="submit" kind="danger--tertiary" name="action" value="disable" disabled={pending}>
                Turn off
              </Button>
            </Stack>
          </Stack>
        </form>
      ) : null}
    </Panel>
  );
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <Stack gap={5}>
      <Alert kind="info">
        Save these backup codes somewhere safe. Each works once if you lose your device. They won&apos;t be shown again.
      </Alert>
      <CodeSnippet type="multi" feedback="Copied" maxCollapsedNumberOfRows={20}>
        {codes.join("\n")}
      </CodeSnippet>
      <div>
        <Button type="button" size="sm" onClick={onDone}>
          I&apos;ve saved them
        </Button>
      </div>
    </Stack>
  );
}
