"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import QRCode from "qrcode";
import { authClient, errorMessage } from "@/lib/auth-client";
import { Alert, Field, useAction } from "@/components/form";

type Setup = { qr: string; secret: string; backupCodes: string[] };

export function TwoFactorSection({ enabled, hasPassword }: { enabled: boolean; hasPassword: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const { pending, error, done, run } = useAction();

  if (!hasPassword) {
    return (
      <section className="card section">
        <h2>Two-factor authentication</h2>
        <p>Set a password first (see above); two-factor protects password sign-in.</p>
      </section>
    );
  }

  return (
    <section className="card section">
      <h2>
        Two-factor authentication <span className={`pill ${enabled ? "ok" : "muted"}`}>{enabled ? "On" : "Off"}</span>
      </h2>
      <p>A code from an authenticator app (1Password, Google Authenticator, Authy) on every password sign-in.</p>
      <Alert>{error}</Alert>
      <Alert kind="ok">{done}</Alert>

      {codes ? <BackupCodes codes={codes} onDone={() => setCodes(undefined)} /> : null}

      {!enabled && !setup ? (
        <form
          className="form-row"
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
          <Field label="Confirm your password" name="password" type="password" required autoComplete="current-password" />
          <button className="btn" disabled={pending}>
            Set up two-factor
          </button>
        </form>
      ) : null}

      {setup ? (
        <form
          className="form"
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
          <p>1. Scan this with your authenticator app, or enter the key by hand.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="qr" src={setup.qr} alt="QR code for your authenticator app" />
          <code className="mono">{setup.secret}</code>
          <p>2. Enter the 6-digit code it shows.</p>
          <div className="form-row">
            <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" required className="code" />
            <button className="btn" disabled={pending}>
              Turn on
            </button>
            <button type="button" className="btn secondary" onClick={() => setSetup(undefined)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {enabled ? (
        <form
          className="form-row"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const password = String(f.get("password"));
            const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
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
          }}
        >
          <Field label="Confirm your password" name="password" type="password" required autoComplete="current-password" />
          <button className="btn secondary" name="action" value="codes" disabled={pending}>
            New backup codes
          </button>
          <button className="btn danger" name="action" value="disable" disabled={pending}>
            Turn off
          </button>
        </form>
      ) : null}
    </section>
  );
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="form mb">
      <Alert kind="info">
        Save these backup codes somewhere safe. Each works once if you lose your device. They won&apos;t be shown again.
      </Alert>
      <div className="codes">
        {codes.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>
      <div className="btn-row">
        <button type="button" className="btn secondary small" onClick={() => navigator.clipboard.writeText(codes.join("\n"))}>
          Copy
        </button>
        <button type="button" className="btn small" onClick={onDone}>
          I&apos;ve saved them
        </button>
      </div>
    </div>
  );
}
