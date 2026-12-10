import type { Metadata } from "next";
import { Topbar } from "@/components/topbar";
import { AuthColumn } from "@/components/page";

export const metadata: Metadata = { robots: { index: false } };

/** One form, centred in a card under the header. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Topbar />
      <main id="main">
        <AuthColumn>{children}</AuthColumn>
      </main>
    </>
  );
}
