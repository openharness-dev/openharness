/**
 * Placeholders shown while a page's data loads (from loading.tsx files).
 * They mirror the real layouts (Page, PageHeader and Panel cards) so
 * nothing jumps when the content arrives, and announce themselves once to
 * screen readers.
 */

import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Page } from "@/components/page";

/** The page title block: optional eyebrow, the heading, a line of description. */
function Head({ eyebrow = false }: { eyebrow?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      {eyebrow ? <Skeleton className="h-3 w-20" /> : null}
      <Skeleton className="h-7 w-2/5" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}

/** A panel card with a title and a few rows. */
function Rows({ n = 4 }: { n?: number }) {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-4 w-36" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {Array.from({ length: n }, (_, i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-4" style={{ width: `${55 - i * 7}%` }} />
            <Skeleton className="h-3 w-[30%]" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Busy({ label = "Loading…", children }: { label?: string; children: ReactNode }) {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">
        {label}
      </p>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

/** A list page: title, intro, one panel of rows. */
export function ListSkeleton() {
  return (
    <Busy>
      <Page>
        <Head />
        <Rows />
      </Page>
    </Busy>
  );
}

/** A detail page: title, intro, a few stacked panels. */
export function DetailSkeleton() {
  return (
    <Busy>
      <Page>
        <Head />
        <Rows n={2} />
        <Rows n={3} />
      </Page>
    </Busy>
  );
}

/** The overview: title, a row of four stat tiles, two panels side by side. */
export function OverviewSkeleton() {
  return (
    <Busy>
      <Page>
        <Head eyebrow />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Card key={i}>
              <CardContent className="flex flex-col gap-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-8 w-10" />
                <Skeleton className="h-3 w-28" />
              </CardContent>
            </Card>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Rows n={3} />
          <Rows n={3} />
        </div>
      </Page>
    </Busy>
  );
}

/** The harness editor: a bar, a list of sections, then the open section. */
export function EditorSkeleton() {
  return (
    <Busy label="Loading the editor…">
      <div className="flex flex-col gap-6 px-6 py-8 lg:px-10">
        <Skeleton className="h-4 w-64" />
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
          <div className="flex flex-col gap-2">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-4" style={{ width: `${60 + ((i * 13) % 35)}%` }} />
            ))}
          </div>
          <div className="flex flex-col gap-8">
            <Head eyebrow />
            <Rows n={3} />
          </div>
        </div>
      </div>
    </Busy>
  );
}

/** Inside a layout that already renders the page title (settings/org). */
export function SectionSkeleton() {
  return (
    <Busy>
      <Rows n={3} />
    </Busy>
  );
}
