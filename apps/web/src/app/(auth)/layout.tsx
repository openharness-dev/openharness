import type { Metadata } from "next";
import { Topbar } from "@/components/topbar";

export const metadata: Metadata = { robots: { index: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Topbar />
      <main className="auth">
        <div className="card auth-card">{children}</div>
      </main>
    </>
  );
}
