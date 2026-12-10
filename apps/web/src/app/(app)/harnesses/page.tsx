import type { Metadata } from "next";
import { api } from "@/lib/api";
import { ENVIRONMENTS, type HarnessSummary } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { Page, PageHeader, Panel, StatusTag, TableFrame, TextLink } from "@/components/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NewHarnessForm } from "./new-harness-form";

export const metadata: Metadata = { title: "Harnesses" };

export default async function HarnessesPage() {
  const { org, role } = await requireOrg();
  const res = await api<{ harnesses: HarnessSummary[] }>(`/v1/orgs/${org.id}/harnesses`);
  const canWrite = can(role, { harness: ["write"] });

  return (
    <Page>
      <PageHeader title="Harnesses" description={`Every agent in ${org.name}: drafted, versioned and promoted from dev to production.`} />

      {canWrite ? <NewHarnessForm /> : null}

      {!res.ok ? (
        <Alert>Couldn&apos;t load harnesses: {res.message}</Alert>
      ) : res.data.harnesses.length === 0 ? (
        <Panel
          title="No harnesses yet"
          description={
            canWrite ? "Start one above. Every change autosaves, and versions lock in what works." : "Nobody here has built a harness yet."
          }
        />
      ) : (
        <TableFrame>
          <Table aria-label="Harnesses">
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Latest</TableHead>
                <TableHead>Environments</TableHead>
                <TableHead>Edited</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.harnesses.map((h) => (
                <TableRow key={h.id}>
                  <TableCell>
                    <TextLink href={`/harnesses/${h.id}`}>{h.name}</TextLink>
                    {h.description ? <div className="mt-1 text-xs text-muted-foreground">{h.description}</div> : null}
                  </TableCell>
                  <TableCell>
                    {h.latestVersion ? (
                      <span className="font-mono text-xs">v{h.latestVersion}</span>
                    ) : (
                      <span className="text-xs text-muted-foreground">draft</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      {ENVIRONMENTS.filter((e) => h.environments[e]).map((e) => (
                        <StatusTag key={e} tone="muted">
                          {e} v{h.environments[e]}
                        </StatusTag>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <LocalTime iso={h.updatedAt} />
                    {h.updatedBy ? ` · ${h.updatedBy}` : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
      )}
    </Page>
  );
}
