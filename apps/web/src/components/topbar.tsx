import Link from "next/link";
import type { ReactNode } from "react";
import { getSession } from "@/lib/session";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="OpenHarness home">
      <svg className="brand-mark" viewBox="150 160 420 440" aria-hidden="true">
        <rect x="150" y="160" width="420" height="440" />
        <path d="M343.8 317.3 L384.5 270.8 L499.8 288.2 L518.7 344.3Z M405.6 335.6 L466.3 347.6 L508.9 456.1 L469.7 500.5Z M420.7 398.3 L440.7 456.8 L368.0 547.9 L309.9 536.2Z M374.0 442.7 L333.3 489.2 L218.0 471.8 L199.1 415.7Z M312.2 424.4 L251.5 412.4 L208.9 303.9 L248.1 259.5Z M297.1 361.7 L277.1 303.2 L349.8 212.1 L407.9 223.8Z" />
      </svg>
      <span>OpenHarness</span>
    </Link>
  );
}

export function TopbarFrame({ children }: { children: ReactNode }) {
  return (
    <header className="topbar">
      <Brand />
      {children}
    </header>
  );
}

/** The public top bar: Builder, GitHub, and Sign in or Dashboard. */
export async function Topbar() {
  // The landing page must render even if the database is down.
  const session = await getSession().catch(() => null);
  return (
    <TopbarFrame>
      <nav className="topbar-nav" aria-label="Main">
        {/* Plain links: /build is served by the builder behind a rewrite. */}
        <a href="/build">Builder</a>
        <a href="https://github.com/openharness-dev/openharness" rel="noreferrer">
          GitHub
        </a>
        {session ? <Link href="/dashboard">Dashboard</Link> : <Link href="/sign-in">Sign in</Link>}
      </nav>
    </TopbarFrame>
  );
}
