# UI in the web app

The web app (`apps/web`) is built from [shadcn/ui](https://ui.shadcn.com)
components (Radix primitives, the **Lyra** style) on Tailwind CSS v4, in
**black and white with square corners**.

- **Theme:** `src/app/globals.css`. Black, white and greys only (no hue, so
  "destructive" is ink too), `--radius: 0`, light and a pitch-black dark
  theme. Dark applies when `data-theme="dark"` is set on `<html>` (the
  `oh-theme` cookie) or by the system setting unless light was chosen; the
  `dark:` variant follows the same rule.
- **Type:** IBM Plex Sans and Mono (`font-sans`, `font-mono`), the same as
  openharness.tech.
- **Components:** `src/components/ui/*`, added with
  `npx shadcn@latest add <name>` (config in `components.json`). They are our
  code: edit them when the design needs it. After adding one, make it
  import `cn` from `@/lib/utils` and icons from `@phosphor-icons/react/ssr`.
- **Icons:** Phosphor, always from `@phosphor-icons/react/ssr` (works in
  server and client components). Names end in `Icon`.
- **Shell:** `src/app/(app)/sidebar.tsx` is shadcn's `Sidebar`
  (`collapsible="icon"`): the mark, the organization switcher, the sections,
  then the theme switch, the account menu and the collapse switch. The rail
  opens only from the switch, never on hover. Public pages use
  `PublicHeader` (`components/topbar.tsx`).

## Page structure

`@/components/page` (server-safe) gives every page the same rhythm:

```tsx
<Page>
  <PageHeader
    breadcrumb={<Breadcrumb>…</Breadcrumb>}
    title="Harnesses"
    description="Every agent in your org…"
    actions={<LinkButton href="/harnesses/new">New harness</LinkButton>}
  />
  <Panel title="Versions" description="…" actions={<LinkButton variant="ghost" size="sm" href="…">All</LinkButton>}>
    <TableFrame>
      <Table>…</Table>
    </TableFrame>
  </Panel>
</Page>
```

- `Page narrow` for forms and reading pages.
- `Panel` is a Card: title and description on the left, `actions` on the
  right, content stacked below.
- Several cards side by side: CSS grid, e.g.
  `grid gap-4 sm:grid-cols-2 lg:grid-cols-4`.
- Sign-in and the other public forms: `AuthColumn`.
- Text: Tailwind (`text-2xl font-semibold tracking-tight` for page titles,
  `text-sm` body, `text-xs text-muted-foreground` for labels and help,
  `font-mono` for code). Colours only through tokens (`bg-card`,
  `bg-muted`, `text-muted-foreground`, `border`).

## Components

| Need | Use |
|---|---|
| Action | `Button` (default = solid; `outline` secondary; `ghost` quiet; `destructive` for deletes, always behind `useConfirm`) |
| Link that looks like a button | `LinkButton` |
| Inline link | `TextLink` |
| Text / password field | `Field` (`@/components/form`), or `Label` + `Input` |
| Select | `NativeSelect` + `NativeSelectOption` (a real `<select>`: works with FormData) |
| Long text | `Textarea` |
| Checkbox / switch / choice cards | `Checkbox` / `Switch` / `RadioGroup` |
| Message | `Alert` (`@/components/form`) |
| Confirmation | `useConfirm()` (`@/components/form`) = `AlertDialog` |
| Table | `TableFrame` + `Table` parts (`TableHeader` is the `<thead>`, `TableHead` a `<th>`) |
| Status | `StatusTag` (`ok` / `bad` / `muted`) or `Badge` |
| Copyable value or command | `CodeBlock` (`@/components/code-block`; `inline` inside a sentence) |
| Busy state | `Busy`, `Spinner`; page placeholders `Skeleton` (`@/components/skeleton`) |
| Breadcrumb | `Breadcrumb` parts (`BreadcrumbLink asChild` around Next `Link`) |
| Collapsible section | `Accordion` |
| Menu | `DropdownMenu` |

## Rules

- Keep every user-visible string exactly as it is unless the change is the
  point; CI and QA cases look for some of them.
- Keep behaviour: `useAction` pending/error/done, pending labels,
  `useConfirm`, aria attributes, focus handling, `name` attributes on form
  fields (forms read FormData).
- No `rounded-*`, no colours outside the tokens, no inline `style` for
  layout.
