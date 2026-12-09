import Link from "next/link";
import type { ReactNode } from "react";
import { getSession } from "@/lib/session";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";

export { Brand };

export function TopbarFrame({ children }: { children: ReactNode }) {
  return (
    <header className="topbar">
      <Brand />
      {children}
      <ThemeToggle />
    </header>
  );
}

/** The public top bar: GitHub, and Sign in or Dashboard. */
export async function Topbar() {
  // The landing page must render even if the database is down.
  const session = await getSession().catch(() => null);
  return (
    <TopbarFrame>
      <nav className="topbar-nav" aria-label="Main">
        <a href="https://github.com/openharness-dev/openharness" rel="noreferrer">
          GitHub
        </a>
        {session ? <Link href="/dashboard">Dashboard</Link> : <Link href="/sign-in">Sign in</Link>}
      </nav>
    </TopbarFrame>
  );
}
