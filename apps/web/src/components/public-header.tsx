"use client";
// The header on public pages (sign-in, sign-up, invitations, not found):
// the mark and name, GitHub, Sign in or Dashboard, and the theme switch.
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { MoonIcon, SunIcon } from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import { OpenHarnessMark } from "./logo";

const subscribe = () => () => {};

export function PublicHeader({ signedIn, savedTheme }: { signedIn: boolean; savedTheme?: "light" | "dark" }) {
  const system = useSyncExternalStore(
    subscribe,
    () => (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    () => "light",
  );
  const [chosen, setChosen] = useState(savedTheme);
  const theme = chosen ?? system;
  return (
    <header className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b bg-background/90 px-4 backdrop-blur">
      <Link href="/" className="mr-auto flex items-center gap-2 text-sm font-semibold">
        <OpenHarnessMark />
        OpenHarness
      </Link>
      <nav aria-label="Main" className="flex items-center gap-1">
        <Button asChild variant="ghost">
          <a href="https://github.com/openharness-dev/openharness" rel="noreferrer">
            GitHub
          </a>
        </Button>
        {signedIn ? (
          <Button asChild variant="ghost">
            <Link href="/dashboard">Dashboard</Link>
          </Button>
        ) : (
          <Button asChild variant="ghost">
            <Link href="/sign-in">Sign in</Link>
          </Button>
        )}
      </nav>
      <Button
        variant="outline"
        size="icon"
        aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        onClick={() => {
          const next = theme === "dark" ? "light" : "dark";
          document.documentElement.dataset.theme = next;
          const secure = window.location.protocol === "https:" ? "; secure" : "";
          document.cookie = `oh-theme=${next}; path=/; max-age=31536000; samesite=lax${secure}`;
          setChosen(next);
        }}
      >
        {theme === "dark" ? <SunIcon /> : <MoonIcon />}
      </Button>
    </header>
  );
}
