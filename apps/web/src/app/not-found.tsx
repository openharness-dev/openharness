import Link from "next/link";
import { Topbar } from "@/components/topbar";

export default function NotFound() {
  return (
    <>
      <Topbar />
      <main className="auth">
        <div className="card auth-card">
          <h1>Nothing here</h1>
          <p>This address doesn&apos;t lead anywhere. It may have moved, or the link was mistyped.</p>
          <Link className="btn block" href="/dashboard">
            Go to OpenHarness
          </Link>
        </div>
      </main>
    </>
  );
}
