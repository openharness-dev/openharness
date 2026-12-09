"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { Button, Select, SelectItem } from "@carbon/react";
import { authClient } from "@/lib/auth-client";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { switchOrg } from "./actions";

type Item = { href: string; label: string; icon: ReactNode; exact?: boolean };

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "square" as const };
const icons = {
  overview: (
    <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
      <rect x="1.5" y="1.5" width="5.5" height="5.5" />
      <rect x="9" y="1.5" width="5.5" height="5.5" />
      <rect x="1.5" y="9" width="5.5" height="5.5" />
      <rect x="9" y="9" width="5.5" height="5.5" />
    </svg>
  ),
  harnesses: (
    <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
      <path d="M8 1.5 14.5 5 8 8.5 1.5 5Z" />
      <path d="M1.5 8 8 11.5 14.5 8M1.5 11 8 14.5 14.5 11" />
    </svg>
  ),
  deployments: (
    <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
      <rect x="1.5" y="2" width="13" height="4.5" />
      <rect x="1.5" y="9.5" width="13" height="4.5" />
      <path d="M4 4.25h1M4 11.75h1" />
    </svg>
  ),
  cloud: (
    <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
      <path d="M4.5 13h7.5a3 3 0 0 0 .4-6 4.2 4.2 0 0 0-8.1-.7A3.4 3.4 0 0 0 4.5 13Z" />
    </svg>
  ),
  members: (
    <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
      <circle cx="6" cy="5" r="2.6" />
      <path d="M1.5 14c0-2.6 2-4.4 4.5-4.4s4.5 1.8 4.5 4.4" />
      <path d="M10.5 2.6a2.6 2.6 0 0 1 0 4.8M12.5 9.9c1.3.6 2 1.9 2 4.1" />
    </svg>
  ),
  audit: (
    <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
      <rect x="2.5" y="1.5" width="11" height="13" />
      <path d="M5 5h6M5 8h6M5 11h3.5" />
    </svg>
  ),
  account: (
    <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
      <circle cx="8" cy="5.5" r="3" />
      <path d="M2 14.5c.6-2.8 3-4.5 6-4.5s5.4 1.7 6 4.5" />
    </svg>
  ),
};

export function Sidebar({
  orgs,
  activeOrgId,
  user,
  canAudit,
  savedCollapsed,
}: {
  orgs: { id: string; name: string }[];
  activeOrgId: string;
  user: { name: string; email: string };
  canAudit: boolean;
  /** From the oh-sidebar cookie; undefined until the user chooses. */
  savedCollapsed?: boolean;
}) {
  const path = usePathname();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [switchError, setSwitchError] = useState<string>();
  const [signingOut, setSigningOut] = useState(false);
  // The phone menu is open only on the page it was opened on, so following
  // a link closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;

  const groups: { label: string; items: Item[] }[] = [
    { label: "", items: [{ href: "/dashboard", label: "Overview", icon: icons.overview }] },
    { label: "Build", items: [{ href: "/harnesses", label: "Harnesses", icon: icons.harnesses }] },
    {
      label: "Run",
      items: [
        { href: "/deployments", label: "Deployments", icon: icons.deployments },
        { href: "/cloud-accounts", label: "Cloud accounts", icon: icons.cloud },
      ],
    },
    {
      label: "Organization",
      items: [
        { href: "/settings/org", label: "Members", icon: icons.members, exact: true },
        ...(canAudit ? [{ href: "/settings/org/audit", label: "Audit log", icon: icons.audit }] : []),
      ],
    },
  ];
  const isCurrent = (i: Item) =>
    path === i.href || (!i.exact && path.startsWith(`${i.href}/`)) ? ("page" as const) : undefined;

  // Icons only when the user chose it; until then, only beside the
  // full-width harness editor. The choice is kept in a cookie the layout
  // reads, so the server renders the same width (no jump on load).
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const compact = collapsed ?? /^\/harnesses\/[^/]+\/edit/.test(path);
  const toggleCompact = () => {
    const next = !compact;
    setCollapsed(next);
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `oh-sidebar=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax${secure}`;
  };

  return (
    <aside className="sidebar" data-open={open || undefined} data-compact={compact || undefined}>
      <div className="sidebar-head">
        <Brand />
        <button
          type="button"
          className="sidebar-toggle"
          aria-expanded={open}
          aria-controls="sidebar-body"
          onClick={() => setOpenOn(open ? null : path)}
        >
          <span className="sr-only">Menu</span>
          <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
            {open ? <path d="M3 3l10 10M13 3 3 13" /> : <path d="M2 4h12M2 8h12M2 12h12" />}
          </svg>
        </button>
      </div>

      <div className="sidebar-body" id="sidebar-body">
        <div className="org-switch">
          <Select
            id="org-switch"
            size="sm"
            labelText={<span className="sidebar-label">Organization</span>}
            value={activeOrgId}
            disabled={pending}
            onChange={(e) => {
              const id = e.target.value;
              setSwitchError(undefined);
              start(async () => {
                const err = await switchOrg(id);
                if (err) setSwitchError(err);
                else router.refresh();
              });
            }}
          >
            {orgs.map((o) => (
              <SelectItem key={o.id} value={o.id} text={o.name} />
            ))}
          </Select>
          {pending ? <small className="sidebar-note" role="status">Switching…</small> : null}
          {switchError ? (
            <small className="sidebar-note bad" role="alert">
              {switchError}
            </small>
          ) : null}
        </div>

        <nav className="sidebar-nav" aria-label="Main">
          {groups.map((g) => (
            <div className="sidebar-group" key={g.label || "top"}>
              {g.label ? <p className="sidebar-label">{g.label}</p> : null}
              {g.items.map((i) => (
                <Link key={i.href} href={i.href} aria-current={isCurrent(i)} title={compact ? i.label : undefined}>
                  {i.icon}
                  <span>{i.label}</span>
                  <Pending />
                </Link>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <Link
            className="sidebar-user"
            href="/settings/account"
            aria-current={path.startsWith("/settings/account") ? "page" : undefined}
          >
            {icons.account}
            <span>
              <strong>{user.name || "Account"}</strong>
              <small>{user.email}</small>
            </span>
          </Link>
          <div className="sidebar-actions">
            <Button
              kind="tertiary"
              size="sm"
              disabled={signingOut}
              onClick={async () => {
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
            </Button>
            <ThemeToggle />
          </div>
          <button
            type="button"
            className="sidebar-collapse"
            onClick={toggleCompact}
            aria-pressed={compact}
            title={compact ? "Expand sidebar" : "Collapse sidebar"}
          >
            <svg viewBox="0 0 16 16" {...stroke} aria-hidden="true">
              <rect x="1.5" y="2" width="13" height="12" />
              <path d="M5.5 2v12" />
              {compact ? <path d="M8.5 6l2 2-2 2" /> : <path d="M11 6l-2 2 2 2" />}
            </svg>
            <span>{compact ? "Expand" : "Collapse sidebar"}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}

/** A small spinner on the link that was just clicked, until its page loads. */
function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <i className="nav-pending" role="status" aria-label="Loading" /> : null;
}
