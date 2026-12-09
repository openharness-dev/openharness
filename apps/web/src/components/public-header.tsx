"use client";
// The header on public pages (sign-in, sign-up, invitations, not found):
// Carbon's UI shell header in Gray 100, with GitHub, Sign in or Dashboard,
// and the theme switch.
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { Header, HeaderGlobalAction, HeaderGlobalBar, HeaderMenuItem, HeaderName, HeaderNavigation, Theme } from "@carbon/react";
import { Asleep, Light } from "@carbon/icons-react";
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
    <Theme theme="g100">
      <Header aria-label="OpenHarness">
        <HeaderName as={Link} href="/" prefix="">
          <span className="oh-brand">
            <OpenHarnessMark />
            OpenHarness
          </span>
        </HeaderName>
        <HeaderNavigation aria-label="Main">
          <HeaderMenuItem href="https://github.com/openharness-dev/openharness" rel="noreferrer">
            GitHub
          </HeaderMenuItem>
          {signedIn ? (
            <HeaderMenuItem as={Link} href="/dashboard">
              Dashboard
            </HeaderMenuItem>
          ) : (
            <HeaderMenuItem as={Link} href="/sign-in">
              Sign in
            </HeaderMenuItem>
          )}
        </HeaderNavigation>
        <HeaderGlobalBar>
          <HeaderGlobalAction
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            tooltipAlignment="end"
            onClick={() => {
              const next = theme === "dark" ? "light" : "dark";
              document.documentElement.dataset.theme = next;
              const secure = window.location.protocol === "https:" ? "; secure" : "";
              document.cookie = `oh-theme=${next}; path=/; max-age=31536000; samesite=lax${secure}`;
              setChosen(next);
            }}
          >
            {theme === "dark" ? <Light size={20} /> : <Asleep size={20} />}
          </HeaderGlobalAction>
        </HeaderGlobalBar>
      </Header>
    </Theme>
  );
}
