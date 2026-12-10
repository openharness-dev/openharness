import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { StatusTag } from "@/components/page";

/** One count on the overview: a card that links to its page (Next's Link,
 *  so modified clicks still open a new tab as usual). */
export function StatTile({ href, label, value, note, bad }: { href: string; label: string; value?: number; note: string; bad?: boolean }) {
  return (
    <Link href={href} className="group block h-full outline-none focus-visible:ring-1 focus-visible:ring-ring">
      <Card className="h-full transition-colors group-hover:bg-muted">
        <CardContent className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">{label}</span>
          <span className="text-3xl font-semibold tabular-nums">{value ?? "–"}</span>
          {bad ? (
            <span>
              <StatusTag tone="bad">{note}</StatusTag>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{note}</span>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}
