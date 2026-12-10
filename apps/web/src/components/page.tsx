// The app's page structure, built from shadcn/ui: every page is a Page with
// a PageHeader and Panels, so they all share one rhythm (widths, spacing,
// type). Server-safe: no hooks, no handlers.
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

type ButtonLook = Pick<ComponentProps<typeof Button>, "variant" | "size" | "className">;

/** A button that navigates with Next's client-side Link. */
export function LinkButton({
  href,
  variant,
  size,
  className,
  children,
  ...link
}: ButtonLook & { href: string; children: ReactNode } & Omit<ComponentProps<typeof Link>, "href" | "className" | "children">) {
  return (
    <Button asChild variant={variant} size={size} className={className}>
      <Link href={href} {...link}>
        {children}
      </Link>
    </Button>
  );
}

/** An inline text link (underlined, in the text colour). Plain <a> for
 *  external or download links (`external`), Next's Link otherwise. */
export function TextLink({
  href,
  external,
  className,
  children,
  ...rest
}: { href: string; external?: boolean; className?: string; children: ReactNode } & Omit<
  ComponentProps<"a">,
  "href" | "className" | "children"
>) {
  const cls = cn("font-medium underline underline-offset-4 hover:text-muted-foreground", className);
  return external ? (
    <a href={href} className={cls} {...rest}>
      {children}
    </a>
  ) : (
    <Link href={href} className={cls} {...rest}>
      {children}
    </Link>
  );
}

/** A status in three tones: ok (solid), bad (outlined), muted (grey). */
export function StatusTag({ tone, children }: { tone: string; children: ReactNode }) {
  const variant = tone === "ok" ? "default" : tone === "bad" ? "outline" : "secondary";
  return <Badge variant={variant}>{children}</Badge>;
}

/** Something in progress: a spinner and a short label. */
export function Busy({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-2 text-sm text-muted-foreground", className)}>
      <Spinner />
      {children}
    </span>
  );
}

/** A page: a centred column with sections stacked. `narrow` for forms and
 *  reading pages. */
export function Page({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  return (
    <div className={cn("mx-auto flex w-full flex-col gap-6 px-6 py-8 lg:px-10", narrow ? "max-w-3xl" : "max-w-7xl")}>
      {children}
    </div>
  );
}

/** The page title block: optional breadcrumb and eyebrow, the title, an
 *  optional description and actions. */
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
    <header className="flex flex-col gap-4">
      {breadcrumb}
      <div className="flex flex-col gap-2">
        {eyebrow ? <p className="font-mono text-xs tracking-wide text-muted-foreground uppercase">{eyebrow}</p> : null}
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="max-w-3xl text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** A section of a page: a card with a title and an optional line of
 *  description on the left, optional actions on the right, then its
 *  content. */
export function Panel({
  title,
  description,
  actions,
  children,
  id,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <Card id={id} className={className}>
      {title || description || actions ? (
        <CardHeader>
          {title ? <CardTitle className="text-sm font-semibold">{title}</CardTitle> : null}
          {description ? <CardDescription className="text-sm">{description}</CardDescription> : null}
          {actions ? <CardAction className="flex flex-wrap gap-2 self-center">{actions}</CardAction> : null}
        </CardHeader>
      ) : null}
      {children ? <CardContent className="flex flex-col gap-4 text-sm">{children}</CardContent> : null}
    </Card>
  );
}

/** A table in a bordered frame (tables inside panels and on their own). */
export function TableFrame({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("overflow-x-auto border", className)}>{children}</div>;
}

/** Sign-in, sign-up, password and invite pages: one form, centred in a card
 *  under the public header. */
export function AuthColumn({ children }: { children: ReactNode }) {
  return (
    <div className="flex justify-center px-4 py-12 sm:py-16">
      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col gap-6 text-sm">{children}</CardContent>
      </Card>
    </div>
  );
}
