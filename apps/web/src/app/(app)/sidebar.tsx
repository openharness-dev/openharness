"use client";
// The app's frame: Carbon's UI shell. A Gray 100 header (menu button, the
// OpenHarness mark and name with the current organization, the theme switch,
// an organization switcher panel and an account panel) over a side nav with
// every section. On large screens the side nav is
// always there (or a rail of icons, collapsed by the menu button and beside
// the editor); on small ones the menu button opens it over the page.
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import {
  Content,
  Header,
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderMenuButton,
  HeaderName,
  HeaderPanel,
  InlineLoading,
  SideNav,
  SideNavDivider,
  SideNavItems,
  SideNavLink,
  SkipToContent,
  Switcher,
  SwitcherDivider,
  SwitcherItem,
  Theme,
} from "@carbon/react";
import { Asleep, Catalog, Cloud, Dashboard, Deploy, Layers, Light, Switcher as SwitcherIcon, UserAvatar, UserMultiple } from "@carbon/icons-react";
import { OpenHarnessMark } from "@/components/logo";
import { authClient } from "@/lib/auth-client";
import { switchOrg } from "./actions";

type Item = { href: string; label: string; icon: typeof Dashboard; exact?: boolean };

const subscribe = () => () => {};
const LARGE = "(min-width: 1056px)";
const subscribeLarge = (cb: () => void) => {
  const m = window.matchMedia(LARGE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** The theme now in effect: the saved choice, else the system setting. */
function useEffectiveTheme(saved?: "light" | "dark") {
  const system = useSyncExternalStore(
    subscribe,
    () => (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    () => "light",
  );
  const [chosen, setChosen] = useState(saved);
  return [chosen ?? system, setChosen] as const;
}

export function Sidebar({
  orgs,
  activeOrgId,
  user,
  canAudit,
  savedCollapsed,
  savedTheme,
  children,
}: {
  orgs: { id: string; name: string }[];
  activeOrgId: string;
  user: { name: string; email: string };
  canAudit: boolean;
  /** From the oh-sidebar cookie; undefined until the user chooses. */
  savedCollapsed?: boolean;
  /** From the oh-theme cookie; undefined follows the system. */
  savedTheme?: "light" | "dark";
  children: ReactNode;
}) {
  const path = usePathname();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [switchError, setSwitchError] = useState<string>();
  const [signingOut, setSigningOut] = useState(false);
  // One header panel open at a time: organizations or account.
  const [panel, setPanel] = useState<"orgs" | "account" | null>(null);
  const togglePanel = (p: "orgs" | "account") => setPanel((cur) => (cur === p ? null : p));
  const activeOrg = orgs.find((o) => o.id === activeOrgId);
  // Small screens: the side nav opens over the page, only on the page it
  // was opened on (following a link closes it).
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  // Large screens: a rail of icons when the user chose it, else only
  // beside the full-width harness editor. Kept in a cookie the layout reads.
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const rail = collapsed ?? /^\/harnesses\/[^/]+\/edit/.test(path);
  const [theme, setTheme] = useEffectiveTheme(savedTheme);
  // Carbon's large breakpoint: the side nav is part of the layout there
  // (expanded, or a rail); below it, it only opens over the page. Assume
  // large when rendering on the server.
  const large = useSyncExternalStore(subscribeLarge, () => window.matchMedia(LARGE).matches, () => true);
  const expanded = large ? !rail : open;

  const secure = () => (window.location.protocol === "https:" ? "; secure" : "");
  const onMenu = () => {
    if (!large) {
      setOpenOn(open ? null : path);
      return;
    }
    const next = !rail;
    setCollapsed(next);
    document.cookie = `oh-sidebar=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax${secure()}`;
  };
  const onTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    document.cookie = `oh-theme=${next}; path=/; max-age=31536000; samesite=lax${secure()}`;
    setTheme(next);
  };

  const groups: Item[][] = [
    [{ href: "/dashboard", label: "Overview", icon: Dashboard }],
    [{ href: "/harnesses", label: "Harnesses", icon: Layers }],
    [
      { href: "/deployments", label: "Deployments", icon: Deploy },
      { href: "/cloud-accounts", label: "Cloud accounts", icon: Cloud },
    ],
    [
      { href: "/settings/org", label: "Members", icon: UserMultiple, exact: true },
      ...(canAudit ? [{ href: "/settings/org/audit", label: "Audit log", icon: Catalog }] : []),
    ],
  ];
  const isCurrent = (i: Item) => path === i.href || (!i.exact && path.startsWith(`${i.href}/`));

  return (
    <>
      <Theme theme="g100">
        <Header aria-label="OpenHarness">
          <SkipToContent />
          <HeaderMenuButton
            aria-label={large ? (rail ? "Expand navigation" : "Collapse navigation") : open ? "Close menu" : "Open menu"}
            isCollapsible
            isActive={!large && open}
            aria-expanded={expanded}
            onClick={onMenu}
          />
          <HeaderName as={Link} href="/dashboard" prefix="">
            <span className="oh-brand">
              <OpenHarnessMark />
              OpenHarness
            </span>
            {activeOrg ? <span className="oh-brand-org">{activeOrg.name}</span> : null}
          </HeaderName>
          <HeaderGlobalBar>
            {pending ? <InlineLoading className="oh-header-status" description="Switching…" /> : null}
            <HeaderGlobalAction
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              tooltipAlignment="end"
              onClick={onTheme}
            >
              {theme === "dark" ? <Light size={20} /> : <Asleep size={20} />}
            </HeaderGlobalAction>
            <HeaderGlobalAction
              aria-label="Organizations"
              aria-expanded={panel === "orgs"}
              tooltipAlignment="end"
              isActive={panel === "orgs"}
              onClick={() => togglePanel("orgs")}
            >
              <SwitcherIcon size={20} />
            </HeaderGlobalAction>
            <HeaderGlobalAction
              aria-label="Account"
              aria-expanded={panel === "account"}
              tooltipAlignment="end"
              isActive={panel === "account" || path.startsWith("/settings/account")}
              onClick={() => togglePanel("account")}
            >
              <UserAvatar size={20} />
            </HeaderGlobalAction>
          </HeaderGlobalBar>

          <HeaderPanel expanded={panel === "orgs"} aria-label="Organizations" onHeaderPanelFocus={() => setPanel(null)}>
            <Switcher aria-label="Organizations" expanded={panel === "orgs"}>
              <li className="oh-panel-label">Organizations</li>
              {orgs.map((o) => (
                <SwitcherItem
                  key={o.id}
                  aria-label={o.name}
                  isSelected={o.id === activeOrgId}
                  onClick={() => {
                    setPanel(null);
                    if (o.id === activeOrgId) return;
                    setSwitchError(undefined);
                    start(async () => {
                      const err = await switchOrg(o.id);
                      if (err) setSwitchError(err);
                      else router.refresh();
                    });
                  }}
                >
                  {o.name}
                </SwitcherItem>
              ))}
              <SwitcherDivider />
              <SwitcherItem aria-label="New organization" href="/settings/org" onClick={() => setPanel(null)}>
                New organization
              </SwitcherItem>
            </Switcher>
          </HeaderPanel>

          <HeaderPanel expanded={panel === "account"} aria-label="Account" onHeaderPanelFocus={() => setPanel(null)}>
            <Switcher aria-label="Account" expanded={panel === "account"}>
              <li className="oh-panel-user">
                <span className="cds--type-heading-compact-01">{user.name || "Account"}</span>
                <span className="cds--type-label-01">{user.email}</span>
              </li>
              <SwitcherDivider />
              <SwitcherItem
                aria-label="Account settings"
                href="/settings/account"
                onClick={(e: React.MouseEvent) => {
                  e.preventDefault();
                  setPanel(null);
                  router.push("/settings/account");
                }}
              >
                Account settings
              </SwitcherItem>
              <SwitcherItem
                aria-label={signingOut ? "Signing out…" : "Sign out"}
                onClick={async () => {
                  if (signingOut) return;
                  setSigningOut(true);
                  try {
                    await authClient.signOut();
                  } finally {
                    // Leave even if the request failed: the next page checks the session.
                    window.location.assign("/");
                  }
                }}
              >
                {signingOut ? "Signing out…" : "Sign out"}
              </SwitcherItem>
            </Switcher>
          </HeaderPanel>
        </Header>
      </Theme>

      <SideNav
        aria-label="Main"
        expanded={expanded}
        isRail={large && rail}
        onOverlayClick={() => setOpenOn(null)}
        onSideNavBlur={() => setOpenOn(null)}
      >
        <SideNavItems>
          {switchError ? (
            <li className="oh-nav-note" role="alert">
              {switchError}
            </li>
          ) : null}
          {groups.map((g, gi) => (
            <NavGroup key={gi} divider={gi > 0}>
              {g.map((i) => (
                <SideNavLink key={i.href} as={Link} href={i.href} renderIcon={i.icon} isActive={isCurrent(i)}>
                  {i.label}
                  <Pending />
                </SideNavLink>
              ))}
            </NavGroup>
          ))}
        </SideNavItems>
      </SideNav>

      <Content id="main-content">{children}</Content>
    </>
  );
}

function NavGroup({ divider, children }: { divider: boolean; children: ReactNode }) {
  return (
    <>
      {divider ? <SideNavDivider /> : null}
      {children}
    </>
  );
}

/** A small loading indicator on the link that was just clicked. */
function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <InlineLoading aria-label="Loading" style={{ display: "inline-flex", width: "auto", marginInlineStart: "0.5rem", minBlockSize: 0 }} /> : null;
}
