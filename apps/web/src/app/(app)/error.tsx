"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

/**
 * Shown inside the app shell when a page throws while rendering, so the
 * sidebar stays usable. "Try again" re-renders the page with fresh data.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="page">
      <div className="card section state-card" role="alert">
        <p className="eyebrow">Something went wrong</p>
        <h1 className="page-title">This page didn&apos;t load</h1>
        <p>
          Our side hit an error while loading it. Nothing you saved is lost. Try again, and if it keeps happening, send us
          the reference below.
        </p>
        <div className="btn-row">
          <button
            type="button"
            className="btn"
            disabled={pending}
            onClick={() =>
              start(() => {
                router.refresh();
                reset();
              })
            }
          >
            {pending ? "Retrying…" : "Try again"}
          </button>
          <Link className="btn secondary" href="/dashboard">
            Go to overview
          </Link>
        </div>
        {error.digest ? <p className="muted small mono mt">Reference {error.digest}</p> : null}
      </div>
    </main>
  );
}
