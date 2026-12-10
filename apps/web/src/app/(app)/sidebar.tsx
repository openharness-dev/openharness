"use client";
// The app's frame: shadcn's Sidebar beside the page. The OpenHarness mark
// and name at the top, the organization switcher under it, the sections,
// then the theme switch, the account menu and the collapse switch at the
// bottom. Collapsed, it is a rail of icons (by choice, and beside the
// harness editor) that opens only from the switch, never on hover. On
// phones it opens over the page from the menu button.
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import {
  BuildingsIcon,
  CaretUpDownIcon,
  CheckIcon,
  CloudIcon,
  GearSixIcon,
  ListChecksIcon,
  MoonIcon,
  PlusIcon,
  RocketLaunchIcon,
  SidebarSimpleIcon,
  SignOutIcon,
  SquaresFourIcon,
  StackIcon,
  SunIcon,
  UserCircleIcon,
  UsersIcon,
} from "@phosphor-icons/react/ssr";
import {
  Sidebar as UiSidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { authClient } from "@/lib/auth-client";
import { OpenHarnessMark } from "@/components/logo";
import { switchOrg } from "./actions";

type Item = { href: string; label: string; icon: typeof SquaresFourIcon; exact?: boolean };

const subscribe = () => () => {};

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

const secure = () => (window.location.protocol === "https:" ? "; secure" : "");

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
  // A rail when the user chose it, else only beside the full-width editor.
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const rail = collapsed ?? /^\/harnesses\/[^/]+\/edit/.test(path);
  const setOpen = (open: boolean) => {
    setCollapsed(!open);
    document.cookie = `oh-sidebar=${open ? "expanded" : "collapsed"}; path=/; max-age=31536000; samesite=lax${secure()}`;
  };

  return (
    <TooltipProvider delayDuration={300}>
      <SidebarProvider open={!rail} onOpenChange={setOpen}>
        <Nav orgs={orgs} activeOrgId={activeOrgId} user={user} canAudit={canAudit} savedTheme={savedTheme} />
        <SidebarInset id="main-content" className="min-w-0">
          <div className="sticky top-0 z-10 flex h-12 items-center gap-2 border-b bg-background px-3 md:hidden">
            <SidebarTrigger aria-label="Open menu" />
            <Link href="/dashboard" className="flex items-center gap-2 text-sm font-semibold">
              <OpenHarnessMark size={18} />
              OpenHarness
            </Link>
          </div>
          {children}
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}

function Nav({
  orgs,
  activeOrgId,
  user,
  canAudit,
  savedTheme,
}: {
  orgs: { id: string; name: string }[];
  activeOrgId: string;
  user: { name: string; email: string };
  canAudit: boolean;
  savedTheme?: "light" | "dark";
}) {
  const path = usePathname();
  const router = useRouter();
  const { state, toggleSidebar, isMobile, setOpenMobile } = useSidebar();
  const [pending, start] = useTransition();
  const [switchError, setSwitchError] = useState<string>();
  const [signingOut, setSigningOut] = useState(false);
  const [theme, setTheme] = useEffectiveTheme(savedTheme);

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
  // On phones, following a link closes the menu.
  const closeOnPhone = () => {
    if (isMobile) setOpenMobile(false);
  };

  const groups: { label: string; items: Item[] }[] = [
    {
      label: "Build",
      items: [
        { href: "/dashboard", label: "Overview", icon: SquaresFourIcon },
        { href: "/harnesses", label: "Harnesses", icon: StackIcon },
      ],
    },
    {
      label: "Run",
      items: [
        { href: "/deployments", label: "Deployments", icon: RocketLaunchIcon },
        { href: "/cloud-accounts", label: "Cloud accounts", icon: CloudIcon },
      ],
    },
    {
      label: "Organization",
      items: [
        { href: "/settings/org", label: "Members", icon: UsersIcon, exact: true },
        ...(canAudit ? [{ href: "/settings/org/audit", label: "Audit log", icon: ListChecksIcon }] : []),
      ],
    },
  ];
  const isCurrent = (i: Item) => path === i.href || (!i.exact && path.startsWith(`${i.href}/`));
  const activeOrg = orgs.find((o) => o.id === activeOrgId);

  return (
    <UiSidebar collapsible="icon" aria-label="Main">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip="OpenHarness overview" className="group-data-[collapsible=icon]:justify-center">
              <Link href="/dashboard" onClick={closeOnPhone}>
                <OpenHarnessMark size={18} />
                <span className="text-sm font-semibold group-data-[collapsible=icon]:hidden">OpenHarness</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton tooltip="Switch organization" className="border group-data-[collapsible=icon]:border-transparent">
                  {pending ? <Spinner /> : <BuildingsIcon />}
                  <span className="truncate">{pending ? "Switching…" : (activeOrg?.name ?? "Organization")}</span>
                  <CaretUpDownIcon className="ml-auto group-data-[collapsible=icon]:hidden" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side={isMobile ? "bottom" : "right"} align="start" className="min-w-56">
                <DropdownMenuLabel>Organizations</DropdownMenuLabel>
                {orgs.map((o) => (
                  <DropdownMenuItem key={o.id} onSelect={() => onSwitch(o.id)}>
                    <span className="flex-1 truncate">{o.name}</span>
                    {o.id === activeOrgId ? <CheckIcon /> : null}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings/org" onClick={closeOnPhone}>
                    <PlusIcon />
                    New organization
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
          {switchError ? (
            <li role="alert" className="px-2 text-xs text-foreground">
              {switchError}
            </li>
          ) : null}
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {groups.map((g) => (
          <SidebarGroup key={g.label}>
            <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
            <SidebarMenu>
              {g.items.map((i) => (
                <SidebarMenuItem key={i.href}>
                  <SidebarMenuButton asChild isActive={isCurrent(i)} tooltip={i.label}>
                    <Link href={i.href} onClick={closeOnPhone}>
                      <i.icon />
                      <span>{i.label}</span>
                      <Pending />
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <SidebarSeparator className="mx-0" />
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={onTheme} tooltip={theme === "dark" ? "Light theme" : "Dark theme"}>
              {theme === "dark" ? <SunIcon /> : <MoonIcon />}
              <span>{theme === "dark" ? "Light theme" : "Dark theme"}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton isActive={path.startsWith("/settings/account")} tooltip={user.name || "Account"}>
                  <UserCircleIcon />
                  <span className="truncate">{user.name || "Account"}</span>
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" className="min-w-56">
                <DropdownMenuLabel className="flex flex-col gap-0.5">
                  <span className="truncate text-foreground">{user.name}</span>
                  <span className="truncate font-normal">{user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings/account" onClick={closeOnPhone}>
                    <GearSixIcon />
                    Account settings
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={(e) => {
                    e.preventDefault();
                    void signOut();
                  }}
                >
                  <SignOutIcon />
                  {signingOut ? "Signing out…" : "Sign out"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
          {!isMobile ? (
            <SidebarMenuItem>
              <SidebarMenuButton
                onClick={toggleSidebar}
                aria-expanded={state === "expanded"}
                tooltip={state === "expanded" ? "Collapse menu" : "Expand menu"}
              >
                <SidebarSimpleIcon />
                <span>{state === "expanded" ? "Collapse menu" : "Expand menu"}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
      </SidebarFooter>
    </UiSidebar>
  );
}

/** A small spinner on the link that was just clicked. */
function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <Spinner className="ml-auto" aria-label="Loading" /> : null;
}
