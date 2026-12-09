# Carbon in the web app

The web app (`apps/web`) uses IBM's Carbon design system **as it ships**:
Carbon's components, UI shell, grid, spacing and IBM Plex type. The only
change is colour: Carbon's White (light) and Gray 100 (dark) themes with
every non-grey colour (Carbon's blue, and the red/green/yellow status
colours) replaced by black or white. There is no Tailwind and almost no
custom CSS.

- **Theme:** `src/styles/carbon.scss` (tokens, reset, type classes, grid,
  and the component styles we load; add `@use '@carbon/react/scss/components/<name>';`
  when you use a new component).
- **Shell:** `src/app/(app)/sidebar.tsx` is Carbon's UI shell without a
  header: one full-height `SideNav` with the OpenHarness mark and name, the
  organization switcher (`SideNavMenu`), the sections, then the theme
  switch, the account menu and a collapse switch (to a rail that never opens on hover), and
  `Content` beside it. Public pages use `PublicHeader` (`components/topbar.tsx`).
- **CSS:** `src/app/globals.css` is nearly empty on purpose. Don't add
  styles for things Carbon has a component or token for. The few app-only
  pieces (the editor's loop diagram, chat bubbles) use `var(--cds-*)`
  tokens and Carbon spacing (`var(--cds-spacing-05)` etc.).

## Page structure

Use the helpers in `@/components/carbon` (they're Carbon Grid, Stack, Tile
and type classes):

```tsx
<Page>
  <PageHeader
    breadcrumb={<Breadcrumb noTrailingSlash>…</Breadcrumb>}
    title="Harnesses"
    description="Every agent in your org…"
    actions={<LinkButton href="/harnesses/new">New harness</LinkButton>}
  />
  <Panel title="Versions" description="…">
    <TableContainer>…</TableContainer>
  </Panel>
</Page>
```

- `Panel` puts its title and description on the left and `actions` on the
  right, and its content one Carbon layer up (fields and tiles inside stand
  out from the panel; don't add another `Layer`).
- `Page narrow` for forms and reading pages (10 of 16 columns).
- Sign-in and the other public forms: `AuthColumn` (a centred tile).
- Several tiles side by side: `<Grid narrow>` / `<Column lg={8} md={4} sm={4}>`.
  A nested grid lines up with the panels around it, and one inside a tile
  stays within the tile's padding (rules in `globals.css`).
- Spacing between things: `<Stack gap={5}>` (Carbon's spacing scale:
  3 = 8px, 5 = 16px, 7 = 32px); horizontal rows of buttons:
  `<Stack orientation="horizontal" gap={3}>`.
- Text: Carbon type classes, e.g. `className="cds--type-body-long-01"`,
  `cds--type-label-01` (small/muted), `cds--type-productive-heading-03`,
  `cds--type-code-02` (monospace). No custom font sizes.
- Public pages (sign-in etc.) sit under the fixed header: wrap their
  content in `<Content>`.

## Server and client components

`@carbon/react` calls `createContext` as it loads, so **server components
must not import it directly**: they import from `@/components/carbon`
(client re-exports, plus `LinkButton`, `StatusTag`, `Page`, `PageHeader`,
`Panel`). Add a re-export there when a server page needs another
component. Props must be serializable: no handlers, no `as={Link}`, no
`renderIcon={Icon}` from a server component.

Client components (`"use client"`) import `@carbon/react` and
`@carbon/icons-react` directly.

Carbon's `Button` defaults to `type="button"`: give submit buttons
`type="submit"`.

## Components

| Need | Carbon |
|---|---|
| Primary / secondary / danger action | `Button` kind `primary` / `tertiary` (outlined) or `secondary` / `danger` |
| Link that looks like a button | `LinkButton` (server) or `Button as={Link}` (client) |
| Inline text link | `CarbonLink` / `Link` from `@carbon/react` (`inline`) |
| Text, password | `Field` (`@/components/form`) or `TextInput` / `PasswordInput` |
| Select | `Select` + `SelectItem` (`size="sm" hideLabel` in table rows) |
| Long text | `TextArea` |
| Checkbox / switch / number / range | `Checkbox` / `Toggle` / `NumberInput` / `Slider` |
| Choice cards | `TileGroup` + `RadioTile` |
| Message | `Alert` (`@/components/form`) = `InlineNotification` |
| Confirmation | `useConfirm()` (`@/components/form`) = `Modal` |
| Table | `TableContainer` + `Table` parts (`DataTable` when sorting) |
| List of rows with actions | `ContainedList` + `ContainedListItem`, or a table |
| Status | `StatusTag` (`ok` / `bad` / `muted`) or `Tag` |
| Copyable value or command | `CodeSnippet` (`single` / `multi` / `inline`) |
| Breadcrumb | `Breadcrumb` + `BreadcrumbItem` (child: Next `Link`) |
| Busy state | `InlineLoading`; page placeholders `SkeletonText` / `SkeletonPlaceholder` |
| Progress | `ProgressBar` |
| Collapsible section | `Accordion` + `AccordionItem` |
| Steps | `ProgressIndicator` (vertical) |
| Panel | `Panel` / `Tile` (`Layer` for a nested level) |

## Rules

- Keep every user-visible string exactly as it is unless the change is the
  point; CI and QA cases look for some of them.
- Keep behaviour: `useAction` pending/error/done, pending labels,
  `useConfirm`, aria attributes, focus handling, `name` attributes on form
  fields (forms read FormData).
- No `className` for styling except Carbon's own (`cds--type-*`) and the
  few documented app-only pieces. No inline `style` for layout: use Grid,
  Column and Stack.
