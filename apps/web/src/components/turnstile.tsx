"use client";
import Script from "next/script";
import { useEffect, useRef } from "react";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/**
 * Cloudflare Turnstile bot check. Renders nothing unless a site key is
 * configured; the token goes to Better Auth in the x-captcha-response header.
 */
export function Turnstile({
  siteKey,
  nonce,
  onToken,
  resetKey,
}: {
  siteKey?: string;
  nonce?: string;
  onToken: (token: string | undefined) => void;
  /** Change it (e.g. to the latest error) to get a fresh token: each is single-use. */
  resetKey?: unknown;
}) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | undefined>(undefined);

  function mount() {
    if (!siteKey || !box.current || !window.turnstile || widget.current) return;
    widget.current = window.turnstile.render(box.current, {
      sitekey: siteKey,
      // Follow the app's light/dark switch, or the system without a choice.
      theme: document.documentElement.dataset.theme ?? "auto",
      callback: (t: string) => onToken(t),
      "expired-callback": () => onToken(undefined),
      "error-callback": () => onToken(undefined),
    });
  }

  useEffect(() => {
    mount();
    return () => {
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey]);

  useEffect(() => {
    if (resetKey === undefined || !widget.current || !window.turnstile) return;
    onToken(undefined);
    window.turnstile.reset(widget.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  if (!siteKey) return null;
  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        nonce={nonce}
        onReady={mount}
      />
      <div ref={box} />
    </>
  );
}

export function captchaHeaders(token: string | undefined): Record<string, string> {
  return token ? { "x-captcha-response": token } : {};
}
