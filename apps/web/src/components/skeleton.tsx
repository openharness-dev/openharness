/**
 * Placeholders shown while a page's data loads (from loading.tsx files).
 * They mirror the real layouts (Carbon's Page, PageHeader and Panel
 * structure) so nothing jumps when the content arrives, and announce
 * themselves once to screen readers.
 */

import { Column, Grid, Page, Panel, SkeletonText, Stack, Tile } from "@/components/carbon";

/** The page title block: optional eyebrow, the heading, a line of description. */
function Head({ eyebrow = false }: { eyebrow?: boolean }) {
  return (
    <Stack gap={3}>
      {eyebrow ? <SkeletonText width="5rem" /> : null}
      <SkeletonText heading width="40%" />
      <SkeletonText width="70%" />
    </Stack>
  );
}

/** A panel with a title and a few rows. */
function Rows({ n = 4 }: { n?: number }) {
  return (
    <Panel>
      <SkeletonText heading width="9rem" />
      {Array.from({ length: n }, (_, i) => (
        <div key={i}>
          <SkeletonText width={`${55 - i * 7}%`} />
          <SkeletonText width="30%" />
        </div>
      ))}
    </Panel>
  );
}

function Busy({ label = "Loading…", children }: { label?: string; children: React.ReactNode }) {
  return (
    <div aria-busy="true">
      <p className="cds--visually-hidden" role="status">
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
        <Grid narrow>
          {Array.from({ length: 4 }, (_, i) => (
            <Column key={i} sm={4} md={4} lg={4}>
              <Tile>
                <SkeletonText width="6rem" />
                <SkeletonText heading width="2.5rem" />
                <SkeletonText width="7rem" />
              </Tile>
            </Column>
          ))}
        </Grid>
        <Grid narrow>
          <Column sm={4} md={8} lg={8}>
            <Rows n={3} />
          </Column>
          <Column sm={4} md={8} lg={8}>
            <Rows n={3} />
          </Column>
        </Grid>
      </Page>
    </Busy>
  );
}

/** The harness editor: a bar, a list of sections, then the open section. */
export function EditorSkeleton() {
  return (
    <Busy label="Loading the editor…">
      <Grid>
        <Column sm={4} md={8} lg={16}>
          <SkeletonText width="16rem" />
        </Column>
        <Column sm={4} md={2} lg={4}>
          <Stack gap={3}>
            {Array.from({ length: 10 }, (_, i) => (
              <SkeletonText key={i} width={`${60 + ((i * 13) % 35)}%`} />
            ))}
          </Stack>
        </Column>
        <Column sm={4} md={6} lg={12}>
          <Stack gap={7}>
            <Head eyebrow />
            <Rows n={3} />
          </Stack>
        </Column>
      </Grid>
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
