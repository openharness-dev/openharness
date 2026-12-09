import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import { ENVIRONMENTS, type HarnessSummary } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { Alert } from "@/components/form";
import { StatusTag, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/carbon";
import { NewHarnessForm } from "./new-harness-form";

export const metadata: Metadata = { title: "Harnesses" };

export default async function HarnessesPage() {
  const { org, role } = await requireOrg();
  const res = await api<{ harnesses: HarnessSummary[] }>(`/v1/orgs/${org.id}/harnesses`);
  const canWrite = can(role, { harness: ["write"] });

  return (
    <main className="page">
      <h1 className="page-title">Harnesses</h1>
      <p className="page-sub">Every agent in {org.name}: drafted, versioned and promoted from dev to production.</p>

      {canWrite ? <NewHarnessForm /> : null}

      {!res.ok ? (
        <Alert>Couldn&apos;t load harnesses: {res.message}</Alert>
      ) : res.data.harnesses.length === 0 ? (
        <div className="card section">
          <h2>No harnesses yet</h2>
          <p>
            {canWrite
              ? "Start one above. Every change autosaves, and versions lock in what works."
              : "Nobody here has built a harness yet."}
          </p>
        </div>
      ) : (
        <div className="card table-card section">
          <Table>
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
                    <Link href={`/harnesses/${h.id}`} className="strong-link">
                      {h.name}
                    </Link>
                    {h.description ? <div className="muted small">{h.description}</div> : null}
                  </TableCell>
                  <TableCell className="mono">{h.latestVersion ? `v${h.latestVersion}` : <span className="muted">draft</span>}</TableCell>
                  <TableCell>
                    <span className="env-badges">
                      {ENVIRONMENTS.filter((e) => h.environments[e]).map((e) => (
                        <StatusTag key={e} tone="muted">
                          {e} v{h.environments[e]}
                        </StatusTag>
                      ))}
                    </span>
                  </TableCell>
                  <TableCell className="muted">
                    <LocalTime iso={h.updatedAt} />
                    {h.updatedBy ? ` · ${h.updatedBy}` : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </main>
  );
}
