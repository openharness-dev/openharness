import Link from "next/link";

/** A missing harness, deployment or page, inside the app shell. */
export default function AppNotFound() {
  return (
    <main className="page">
      <div className="card section state-card">
        <p className="eyebrow">404</p>
        <h1 className="page-title">Nothing here</h1>
        <p>
          It may have been deleted, or it belongs to an organization you&apos;re not in right now. Check the organization
          switcher, or head back.
        </p>
        <div className="btn-row">
          <Link className="btn" href="/dashboard">
            Go to overview
          </Link>
          <Link className="btn secondary" href="/harnesses">
            Harnesses
          </Link>
        </div>
      </div>
    </main>
  );
}
