"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "@carbon/react";
import { Page, PageHeader } from "@/components/carbon";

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
    <div role="alert">
      <Page narrow>
        <PageHeader
          eyebrow="Something went wrong"
          title="This page didn't load"
          description="Our side hit an error while loading it. Nothing you saved is lost. Try again, and if it keeps happening, send us the reference below."
          actions={
            <>
              <Button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(() => {
                    router.refresh();
                    reset();
                  })
                }
              >
                {pending ? "Retrying…" : "Try again"}
              </Button>
              <Button as={Link} kind="tertiary" href="/dashboard">
                Go to overview
              </Button>
            </>
          }
        />
        {error.digest ? <p className="cds--type-code-01">Reference {error.digest}</p> : null}
      </Page>
    </div>
  );
}
