/**
 * Placeholders shown while a page's data loads (from loading.tsx files).
 * They mirror the real layouts so nothing jumps when the content arrives,
 * and announce themselves once to screen readers.
 */

import { SkeletonPlaceholder } from "@/components/carbon";

/** One placeholder bar: a Carbon skeleton sized to the text it stands in for. */
function Bar({ w = "100%", h = "0.9rem", className = "" }: { w?: string; h?: string; className?: string }) {
  return <SkeletonPlaceholder className={className || undefined} style={{ width: w, height: h, maxWidth: "100%" }} />;
}

function Head({ wide = false }: { wide?: boolean }) {
  return (
    <>
      {wide ? <Bar w="5rem" h="0.7rem" className="sk-gap" /> : null}
      <Bar w="min(22rem, 70%)" h="2.3rem" className="sk-gap" />
      <Bar w="min(36rem, 90%)" className="sk-gap-lg" />
    </>
  );
}

function Rows({ n = 4 }: { n?: number }) {
  return (
    <div className="card section">
      <Bar w="9rem" h="0.75rem" className="sk-gap-lg" />
      {Array.from({ length: n }, (_, i) => (
        <div className="sk-row" key={i}>
          <div style={{ flex: 1 }}>
            <Bar w={`${55 - i * 7}%`} className="sk-gap-sm" />
            <Bar w="30%" h="0.7rem" />
          </div>
          <Bar w="4.5rem" h="1.2rem" />
        </div>
      ))}
    </div>
  );
}

function Shell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <main className={`page${wide ? " wide" : ""}`} aria-busy="true">
      <p className="sr-only" role="status">
        Loading…
      </p>
      <div aria-hidden="true">{children}</div>
    </main>
  );
}

/** A list page: title, intro, one card of rows. */
export function ListSkeleton() {
  return (
    <Shell>
      <Head />
      <Rows />
    </Shell>
  );
}

/** A detail page: title, intro, a few stacked sections. */
export function DetailSkeleton() {
  return (
    <Shell>
      <Head />
      <Rows n={2} />
      <Rows n={3} />
    </Shell>
  );
}

export function OverviewSkeleton() {
  return (
    <Shell wide>
      <Head wide />
      <div className="stats">
        {Array.from({ length: 4 }, (_, i) => (
          <div className="card stat" key={i}>
            <Bar w="6rem" h="0.7rem" />
            <Bar w="2.5rem" h="2.2rem" />
            <Bar w="7rem" h="0.75rem" />
          </div>
        ))}
      </div>
      <div className="panels">
        <Rows n={3} />
        <Rows n={3} />
      </div>
    </Shell>
  );
}

export function EditorSkeleton() {
  return (
    <div className="editor" aria-busy="true">
      <p className="sr-only" role="status">
        Loading the editor…
      </p>
      <div aria-hidden="true">
        <div className="ed-bar">
          <Bar w="16rem" />
        </div>
        <div className="ed-layout">
          <div className="ed-side">
            {Array.from({ length: 10 }, (_, i) => (
              <Bar key={i} w={`${60 + ((i * 13) % 35)}%`} className="sk-gap" />
            ))}
          </div>
          <div className="ed-main">
            <Bar w="5rem" h="0.7rem" className="sk-gap" />
            <Bar w="min(20rem, 70%)" h="2.2rem" className="sk-gap" />
            <Bar w="min(30rem, 90%)" className="sk-gap-lg" />
            <Rows n={3} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Inside a layout that already renders the page title (settings/org). */
export function SectionSkeleton() {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">
        Loading…
      </p>
      <div aria-hidden="true">
        <Rows n={3} />
      </div>
    </div>
  );
}
