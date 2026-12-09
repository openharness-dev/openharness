import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import { ENVIRONMENTS, type HarnessSummary } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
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
        <p className="alert error">Couldn&apos;t load harnesses: {res.message}</p>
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
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Latest</th>
                <th scope="col">Environments</th>
                <th scope="col">Edited</th>
              </tr>
            </thead>
            <tbody>
              {res.data.harnesses.map((h) => (
                <tr key={h.id}>
                  <td>
                    <Link href={`/harnesses/${h.id}`} className="strong-link">
                      {h.name}
                    </Link>
                    {h.description ? <div className="muted small">{h.description}</div> : null}
                  </td>
                  <td className="mono">{h.latestVersion ? `v${h.latestVersion}` : <span className="muted">draft</span>}</td>
                  <td>
                    <span className="env-badges">
                      {ENVIRONMENTS.filter((e) => h.environments[e]).map((e) => (
                        <span key={e} className="pill muted">
                          {e} v{h.environments[e]}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="muted">
                    <LocalTime iso={h.updatedAt} />
                    {h.updatedBy ? ` · ${h.updatedBy}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
