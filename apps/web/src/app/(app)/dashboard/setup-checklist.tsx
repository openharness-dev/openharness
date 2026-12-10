import { CheckIcon } from "@phosphor-icons/react/ssr";
import { TextLink } from "@/components/page";
import { cn } from "@/lib/utils";

/** The setup steps as a read-only checklist: a ticked box for done steps;
 *  open steps link to where they're done. */
export function SetupChecklist({ steps }: { steps: { done: boolean; label: string; href: string }[] }) {
  return (
    <ol className="flex flex-col gap-2">
      {steps.map((s) => (
        <li key={s.label} className="flex items-center gap-2">
          <span
            aria-hidden
            className={cn(
              "flex size-4 shrink-0 items-center justify-center border",
              s.done ? "border-primary bg-primary text-primary-foreground" : "border-input",
            )}
          >
            {s.done ? <CheckIcon className="size-3" /> : null}
          </span>
          {s.done ? (
            <span>
              {s.label}
              <span className="sr-only"> (done)</span>
            </span>
          ) : (
            <TextLink href={s.href}>{s.label}</TextLink>
          )}
        </li>
      ))}
    </ol>
  );
}
