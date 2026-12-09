import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import { ENVIRONMENTS, type HarnessSummary } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import {
  Page,
  PageHeader,
  Panel,
  Stack,
  StatusTag,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/carbon";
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
        <TableContainer>
          <Table aria-label="Harnesses">
            <TableHead>
              <TableRow>
                <TableHeader>Name</TableHeader>
                <TableHeader>Latest</TableHeader>
                <TableHeader>Environments</TableHeader>
                <TableHeader>Edited</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {res.data.harnesses.map((h) => (
                <TableRow key={h.id}>
                  <TableCell>
                    <Link href={`/harnesses/${h.id}`} className="cds--link">
                      {h.name}
                    </Link>
                    {h.description ? <div className="cds--type-label-01">{h.description}</div> : null}
                  </TableCell>
                  <TableCell>
                    {h.latestVersion ? (
                      <span className="cds--type-code-01">v{h.latestVersion}</span>
                    ) : (
                      <span className="cds--type-label-01">draft</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Stack orientation="horizontal" gap={3}>
                      {ENVIRONMENTS.filter((e) => h.environments[e]).map((e) => (
                        <StatusTag key={e} tone="muted">
                          {e} v{h.environments[e]}
                        </StatusTag>
                      ))}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <LocalTime iso={h.updatedAt} />
                    {h.updatedBy ? ` · ${h.updatedBy}` : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Page>
  );
}
