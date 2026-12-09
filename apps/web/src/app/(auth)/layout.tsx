import type { Metadata } from "next";
import { Topbar } from "@/components/topbar";
import { AuthColumn, Content } from "@/components/carbon";

export const metadata: Metadata = { robots: { index: false } };

/** One form, centred in a tile under the fixed header. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Topbar />
      <Content>
        <AuthColumn>{children}</AuthColumn>
      </Content>
    </>
  );
}
