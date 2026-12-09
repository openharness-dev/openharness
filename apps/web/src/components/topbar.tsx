import { cookies } from "next/headers";
import { getSession } from "@/lib/session";
import { PublicHeader } from "./public-header";

/** The public header: GitHub, and Sign in or Dashboard (Carbon UI shell). */
export async function Topbar() {
  // The landing page must render even if the database is down.
  const session = await getSession().catch(() => null);
  const theme = (await cookies()).get("oh-theme")?.value;
  return <PublicHeader signedIn={Boolean(session)} savedTheme={theme === "light" || theme === "dark" ? theme : undefined} />;
}
