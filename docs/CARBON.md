# Carbon in the web app

The web app (`apps/web`) builds its UI from IBM's Carbon design system,
`@carbon/react`, themed to OpenHarness's own look: the grey panel palette,
black ink, red only for errors, Inter, square shapes, and the corner-bracket
panels. There is no Tailwind.

- **Theme and component styles:** `src/styles/carbon.scss` sets Carbon's
  tokens to our colours (light and dark) and loads only the component
  styles we use. Add a component's styles there when you start using it
  (`@use '@carbon/react/scss/components/<name>';`).
- **Shapes:** the "Carbon" section at the end of `src/app/globals.css`
  reshapes components to the app's look (outlined fields, compact centred
  buttons, outlined uppercase tags, light table headers).
- **Layout stays ours:** `.page`, `.page-title`, `.card.section`, `.form`,
  `.form-row`, `.btn-row`, the dashboard and editor layouts are app CSS.
  Carbon supplies the controls inside them.

## Server and client components

`@carbon/react` calls `createContext` as it loads, so **server components
must not import it directly**: they import Carbon from `@/components/carbon`,
a client module that re-exports the components (each becomes a client
reference) and adds `LinkButton` and `StatusTag`. Add a component there when
a server page needs one. Props must be serializable: strings, numbers,
booleans and elements; no event handlers and no component props
(`as={Link}`, `renderIcon={Icon}`).

Client components (`"use client"`) import `@carbon/react` directly.

- A button that links somewhere, from a server component:
  `<LinkButton href="/harnesses" kind="tertiary">All harnesses</LinkButton>`.
  It navigates client-side with Next's `Link`.
- A status tag: `<StatusTag tone="ok" | "bad" | "muted">` (a small `Tag`).
- Carbon's `Button` defaults to `type="button"`: give submit buttons
  `type="submit"`.

## What to use

| Before | Carbon |
|---|---|
| `<button className="btn">` | `<Button>` (kind `primary`) |
| `.btn.secondary` | `<Button kind="tertiary">` |
| `.btn.danger` | `<Button kind="danger--tertiary">` |
| `.btn.danger-solid` | `<Button kind="danger">` |
| `.btn.small` | `size="sm"` |
| `.btn.block` | `className="block"` |
| `<Link className="btn">` | `<LinkButton href>` |
| `<Field>` (`@/components/form`) | already `TextInput` / `PasswordInput` |
| `<label className="field"><span>X</span><select>` | `<Select id labelText="X"><SelectItem value text /></Select>` |
| a select inside a table row | `<Select size="sm" hideLabel labelText="…">` |
| `<textarea>` | `<TextArea id labelText>` |
| checkbox | `<Checkbox id labelText checked onChange={(_, { checked }) => …}>` |
| on/off switch | `<Toggle id labelText toggled onToggle>` |
| number field | `<NumberInput id label value onChange>` |
| range | `<Slider labelText min max step value onChange>` |
| `<Alert>` / `.alert` | `<Alert>` (`@/components/form`, a Carbon `InlineNotification`) |
| `table.table` | `Table`, `TableHead`, `TableRow`, `TableHeader`, `TableBody`, `TableCell` (keep the `.table-card` wrapper) |
| `.pill.ok` / `.bad` / `.muted` | `<Tag type="high-contrast" / "red" / "gray" size="sm">` |
| breadcrumb `.crumbs` | `<Breadcrumb noTrailingSlash><BreadcrumbItem><Link href>…</Link></BreadcrumbItem>…` |
| copyable command or key | `<CodeSnippet type="single" / "multi" feedback="Copied">` |
| busy text next to an action | `<InlineLoading description="Saving…" />` |
| loading placeholders | `SkeletonText`, `SkeletonPlaceholder` |
| progress | `<ProgressBar label value max>` |
| `<details>` sections | `<Accordion><AccordionItem title>` |
| confirmation | `useConfirm()` (`@/components/form`, a Carbon `Modal`) |

Keep a custom element only when no Carbon component fits (the sidebar, the
editor's step list and loop diagram, the dashboard tiles) and style it with
the app's tokens.

## Rules

- Keep every user-visible string exactly as it is unless the change is the
  point; CI and QA cases look for some of them.
- Keep behaviour: `useAction` pending/error/done states, pending labels,
  `useConfirm` confirmations, aria attributes, focus handling.
- Don't add Tailwind or new global CSS frameworks; component-specific tweaks
  go in the Carbon section of `globals.css` (or `editor.css` for the
  editor).
- Carbon's own blue never appears: every colour comes from the theme.
