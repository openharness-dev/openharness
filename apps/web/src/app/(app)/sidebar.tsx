"use client";
// The app's frame: Carbon's UI shell without a header. One full-height side
// nav holds everything: the OpenHarness mark and name at the top, the
// organization switcher under it, the sections, then the theme switch, the
// account menu and the collapse switch at the bottom. On large screens it is
// always there (or a rail of icons, collapsed by that switch and beside the
// editor; the rail never opens by itself on hover or focus); on small ones a
// menu button opens it over the page.
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import {
  Content,
  IconButton,
  InlineLoading,
  SideNav,
  SideNavDivider,
  SideNavItems,
  SideNavLink,
  SideNavMenu,
  SideNavMenuItem,
} from "@carbon/react";
import {
  Asleep,
  Catalog,
  Close,
  Cloud,
  Dashboard,
  Deploy,
  Layers,
  Light,
  Menu,
  SidePanelClose,
  SidePanelOpen,
  Switcher as SwitcherIcon,
  UserAvatar,
  UserMultiple,
} from "@carbon/icons-react";
import { authClient } from "@/lib/auth-client";
import { OpenHarnessMark } from "@/components/logo";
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
  // Small screens: the side nav opens over the page, only on the page it
  // was opened on (following a link closes it).
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  // Large screens: a rail of icons when the user chose it, else only
  // beside the full-width harness editor. Kept in a cookie the layout reads.
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const rail = collapsed ?? /^\/harnesses\/[^/]+\/edit/.test(path);
  const [theme, setTheme] = useEffectiveTheme(savedTheme);
  // Carbon's large breakpoint. Assume large when rendering on the server.
  const large = useSyncExternalStore(subscribeLarge, () => window.matchMedia(LARGE).matches, () => true);
  const expanded = large ? !rail : open;

  const secure = () => (window.location.protocol === "https:" ? "; secure" : "");
  const toggleRail = () => {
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
  const onSwitch = (id: string) => {
    if (id === activeOrgId) return;
    setSwitchError(undefined);
    start(async () => {
      const err = await switchOrg(id);
      if (err) setSwitchError(err);
      else router.refresh();
    });
  };
  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await authClient.signOut();
    } finally {
      // Leave even if the request failed: the next page checks the session.
      window.location.assign("/");
    }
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
  const activeOrg = orgs.find((o) => o.id === activeOrgId);

  return (
    <>
      {!large ? (
        <div className="oh-nav-toggle">
          <IconButton
            kind="ghost"
            label={open ? "Close menu" : "Open menu"}
            align="right"
            aria-expanded={open}
            aria-controls="side-nav"
            onClick={() => setOpenOn(open ? null : path)}
          >
            {open ? <Close size={20} /> : <Menu size={20} />}
          </IconButton>
        </div>
      ) : null}

      <SideNav
        id="side-nav"
        aria-label="Main"
        isChildOfHeader={false}
        expanded={expanded}
        isRail={large && rail}
        // The rail stays a rail until the user opens it with the switch below.
        addMouseListeners={false}
        addFocusListeners={false}
        onOverlayClick={() => setOpenOn(null)}
        onSideNavBlur={() => setOpenOn(null)}
      >
        <SideNavItems>
          <li className="oh-nav-brand">
            <Link href="/dashboard" aria-label="OpenHarness overview">
              <OpenHarnessMark size={24} />
              <span>OpenHarness</span>
            </Link>
          </li>

          <SideNavMenu title={activeOrg?.name ?? "Organization"} renderIcon={SwitcherIcon} aria-label="Organization">
            {orgs.map((o) => (
              <SideNavMenuItem
                key={o.id}
                href="#"
                isActive={o.id === activeOrgId}
                onClick={(e: React.MouseEvent) => {
                  e.preventDefault();
                  onSwitch(o.id);
                }}
              >
                {o.name}
              </SideNavMenuItem>
            ))}
            <SideNavMenuItem as={Link} href="/settings/org">
              New organization
            </SideNavMenuItem>
          </SideNavMenu>
          {pending ? (
            <li className="oh-nav-note">
              <InlineLoading description="Switching…" />
            </li>
          ) : null}
          {switchError ? (
            <li className="oh-nav-note" role="alert">
              {switchError}
            </li>
          ) : null}

          {groups.map((g, gi) => (
            <NavGroup key={gi}>
              {g.map((i) => (
                <SideNavLink key={i.href} as={Link} href={i.href} renderIcon={i.icon} isActive={isCurrent(i)}>
                  {i.label}
                  <Pending />
                </SideNavLink>
              ))}
            </NavGroup>
          ))}

          <li className="oh-nav-spacer" aria-hidden="true" />
          <SideNavDivider />
          <SideNavLink
            href="#"
            renderIcon={theme === "dark" ? Light : Asleep}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              onTheme();
            }}
          >
            {theme === "dark" ? "Light theme" : "Dark theme"}
          </SideNavLink>
          <SideNavMenu
            title={user.name || "Account"}
            renderIcon={UserAvatar}
            isActive={path.startsWith("/settings/account")}
            aria-label="Account"
          >
            <li className="oh-nav-email">{user.email}</li>
            <SideNavMenuItem as={Link} href="/settings/account" isActive={path.startsWith("/settings/account")}>
              Account settings
            </SideNavMenuItem>
            <SideNavMenuItem
              href="#"
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                void signOut();
              }}
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </SideNavMenuItem>
          </SideNavMenu>
          {large ? (
            <SideNavLink
              href="#"
              renderIcon={rail ? SidePanelOpen : SidePanelClose}
              aria-expanded={!rail}
              aria-controls="side-nav"
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                toggleRail();
              }}
            >
              {rail ? "Expand menu" : "Collapse menu"}
            </SideNavLink>
          ) : null}
        </SideNavItems>
      </SideNav>

      <Content id="main-content">{children}</Content>
    </>
  );
}

function NavGroup({ children }: { children: ReactNode }) {
  return (
    <>
      <SideNavDivider />
      {children}
    </>
  );
}

/** A small loading indicator on the link that was just clicked. */
function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <InlineLoading aria-label="Loading" style={{ display: "inline-flex", width: "auto", marginInlineStart: "0.5rem", minBlockSize: 0 }} /> : null;
}
