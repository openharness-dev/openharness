"use client";
// How server components use @carbon/react, and the app's page structure.
//
// @carbon/react calls createContext as it loads, so server components must
// import Carbon from here: each re-export below becomes a client reference
// they can render with serializable props (no handlers, no component props
// such as as={Link}). Client components may import @carbon/react directly.
//
// Page, PageHeader and Panel give every page the same Carbon structure
// (Grid, Stack, Tile, productive type) without any CSS of our own.
import Link from "next/link";
import { Button, ButtonSet, Column, Grid, Layer, Stack, Tag, Tile, type ButtonProps } from "@carbon/react";
import type { ReactNode } from "react";

export {
  Accordion,
  AccordionItem,
  Breadcrumb,
  BreadcrumbItem,
  Button,
  ButtonSet,
  CodeSnippet,
  Column,
  ContainedList,
  ContainedListItem,
  Content,
  Grid,
  InlineLoading,
  InlineNotification,
  Layer,
  Link as CarbonLink,
  ListItem,
  OrderedList,
  ProgressBar,
  Select,
  SelectItem,
  SkeletonPlaceholder,
  SkeletonText,
  Stack,
  StructuredListBody,
  StructuredListCell,
  StructuredListHead,
  StructuredListRow,
  StructuredListWrapper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
  Tile,
  UnorderedList,
} from "@carbon/react";

type Kind = "primary" | "secondary" | "tertiary" | "ghost" | "danger" | "danger--tertiary" | "danger--ghost";

/** A Carbon button that navigates with Next's client-side Link. */
export function LinkButton({
  href,
  kind = "primary",
  size,
  className,
  children,
  ...rest
}: {
  href: string;
  kind?: Kind;
  size?: "sm" | "md" | "lg";
  className?: string;
  children: ReactNode;
} & Omit<ButtonProps<typeof Link>, "as" | "href" | "kind" | "size" | "children" | "className">) {
  return (
    <Button as={Link} href={href} kind={kind} size={size} className={className} {...rest}>
      {children}
    </Button>
  );
}

/** A status tag in three tones: ok (solid), bad (outlined), muted (grey). */
export function StatusTag({ tone, children }: { tone: string; children: ReactNode }) {
  const type = tone === "ok" ? "high-contrast" : tone === "bad" ? "outline" : "gray";
  return (
    <Tag as="span" type={type} size="sm">
      {children}
    </Tag>
  );
}

/** A page: one full-width column of Carbon's grid, sections stacked with
 *  Carbon's spacing. Use `narrow` for forms and reading pages. */
export function Page({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  return (
    <Grid>
      <Column sm={4} md={8} lg={narrow ? 10 : 16}>
        <Stack gap={7} className="oh-page">
          {children}
        </Stack>
      </Column>
    </Grid>
  );
}

/** The page title block: optional breadcrumb and eyebrow, the title in
 *  Carbon's productive heading 05, an optional description and actions. */
export function PageHeader({
  title,
  description,
  eyebrow,
  breadcrumb,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  breadcrumb?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Stack gap={5}>
      {breadcrumb}
      {eyebrow ? <p className="cds--type-label-01">{eyebrow}</p> : null}
      <Stack gap={3}>
        <h1 className="cds--type-productive-heading-05">{title}</h1>
        {description ? <p className="cds--type-body-long-02">{description}</p> : null}
      </Stack>
      {actions ? (
        <ButtonSet>{actions}</ButtonSet>
      ) : null}
    </Stack>
  );
}

/** A section of a page: a Carbon tile with a heading and an optional line
 *  of description on the left, optional actions on the right, then its
 *  content. The content sits on
 *  the next Carbon layer, so fields and tiles inside stand out from the
 *  panel (don't wrap them in another Layer). */
export function Panel({
  title,
  description,
  actions,
  children,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  id?: string;
}) {
  return (
    <Tile id={id}>
      <Stack gap={5}>
        {title || description || actions ? (
          <div className="oh-panel-head">
            <Stack gap={3}>
              {title ? <h2 className="cds--type-productive-heading-03">{title}</h2> : null}
              {description ? <p className="cds--type-body-long-01">{description}</p> : null}
            </Stack>
            {actions ? <ButtonSet>{actions}</ButtonSet> : null}
          </div>
        ) : null}
        <Layer>
          <Stack gap={5}>{children}</Stack>
        </Layer>
      </Stack>
    </Tile>
  );
}

/** Sign-in, sign-up, password and invite pages: one form, centred in a
 *  Carbon tile under the public header. */
export function AuthColumn({ children }: { children: ReactNode }) {
  return (
    <Grid className="oh-auth">
      <Column sm={4} md={{ span: 6, offset: 1 }} lg={{ span: 6, offset: 5 }}>
        <Tile>
          <Layer>
            <Stack gap={7}>{children}</Stack>
          </Layer>
        </Tile>
      </Column>
    </Grid>
  );
}
