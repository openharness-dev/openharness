"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api, type ApiResult } from "@/lib/api";
import type { BuildLink, EnvName, HarnessSummary, VersionSummary } from "@/lib/harness-types";
import { requireOrg } from "@/lib/session";

// Every harness change goes through the Go API, which checks the caller's
// role and the org; these actions only shape requests and responses. Server
// actions also get Next.js's built-in Origin check (CSRF).

type Result = { error?: string; problems?: string[] } | undefined;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const base = async (id?: string) => {
  const { org } = await requireOrg();
  if (id !== undefined && !ID.test(id)) throw new Error("bad harness id");
  return `/v1/orgs/${org.id}/harnesses${id ? `/${id}` : ""}`;
};

export async function createHarness(_: Result, form: FormData): Promise<Result> {
  const res = await api<HarnessSummary>(await base(), {
    method: "POST",
    body: { name: String(form.get("name") ?? ""), preset: String(form.get("preset") ?? "") || undefined },
  });
  if (!res.ok) return { error: res.message };
  redirect(`/harnesses/${res.data.id}`);
}

export async function renameHarness(id: string, name: string, description: string): Promise<Result> {
  const res = await api(await base(id), { method: "PATCH", body: { name, description } });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/harnesses/${id}`);
}

export async function deleteHarness(id: string): Promise<Result> {
  const res = await api(await base(id), { method: "DELETE" });
  if (!res.ok) return { error: res.message };
  revalidatePath("/harnesses");
}

export async function saveVersion(id: string, message: string): Promise<Result> {
  const res = await api<VersionSummary>(`${await base(id)}/versions`, { method: "POST", body: { message } });
  if (!res.ok) {
    return { error: res.message, problems: Array.isArray(res.details?.problems) ? (res.details.problems as string[]) : undefined };
  }
  revalidatePath(`/harnesses/${id}`);
}

export async function restoreVersion(id: string, version: number): Promise<Result> {
  const res = await api(`${await base(id)}/versions/${Number(version)}/restore`, { method: "POST" });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/harnesses/${id}`);
}

export async function promote(id: string, env: EnvName, version: number): Promise<Result> {
  const res = await api(`${await base(id)}/environments/${env}`, { method: "PUT", body: { version: Number(version) } });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/harnesses/${id}`);
}

// ------------------------------------------------------------------ builds

export type BuildResult = { ok: true; link: BuildLink } | { ok: false; error: string; problems?: string[]; pending?: boolean };

function buildResult(res: ApiResult<BuildLink>): BuildResult {
  if (!res.ok) {
    return { ok: false, error: res.message, problems: Array.isArray(res.details?.problems) ? (res.details.problems as string[]) : undefined };
  }
  // 202: still building. The browser asks again (src/lib/until-built.ts).
  if (res.status === 202) return { ok: false, pending: true, error: "Still building" };
  return { ok: true, link: res.data };
}

/** Builds a signed binary of a saved version (cached by spec and target). */
export async function buildVersion(id: string, version: number, target: string, docker: boolean): Promise<BuildResult> {
  const [os, arch] = String(target).split("/");
  const res = await api<BuildLink>(`${await base(id)}/versions/${Number(version)}/builds`, {
    method: "POST",
    body: { os, arch, docker: docker === true },
    timeoutMs: 100_000,
  });
  const out = buildResult(res);
  if (out.ok) revalidatePath(`/harnesses/${id}`);
  return out;
}

/** Builds the saved draft (the editor's Build step); counts toward the download quota. */
export async function buildDraft(id: string, target: string, docker: boolean): Promise<BuildResult> {
  const [os, arch] = String(target).split("/");
  const res = await api<BuildLink>(`${await base(id)}/draft/builds`, {
    method: "POST",
    body: { os, arch, docker: docker === true },
    timeoutMs: 100_000,
  });
  const out = buildResult(res);
  if (out.ok) revalidatePath(`/harnesses/${id}`);
  return out;
}

/** A fresh 10-minute link for an earlier build. */
export async function buildLink(id: string, buildId: string): Promise<BuildResult> {
  if (!ID.test(buildId)) return { ok: false, error: "No such build." };
  const res = await api<BuildLink>(`${await base(id)}/builds/${buildId}/link`, { method: "POST" });
  return res.ok ? { ok: true, link: res.data } : { ok: false, error: res.message };
}

// ------------------------------------------------------------------ editor

export type SaveDraftResult =
  | { ok: true; revision: number }
  | { ok: false; conflict?: { revision: number; updatedBy: string | null }; error: string };

/** Autosave from the editor; a stale revision comes back as a conflict. */
export async function saveDraft(id: string, spec: unknown, revision: number, force = false): Promise<SaveDraftResult> {
  const res = await api<HarnessSummary>(`${await base(id)}/draft`, {
    method: "PUT",
    body: { spec, revision: Number(revision), force: force === true },
  });
  if (res.ok) return { ok: true, revision: res.data.revision };
  if (res.code === "draft_conflict") {
    const current = (res.details?.current ?? {}) as { revision?: number; updatedBy?: string | null };
    return { ok: false, error: res.message, conflict: { revision: current.revision ?? 0, updatedBy: current.updatedBy ?? null } };
  }
  return { ok: false, error: res.message };
}

/** spec.Validate on the server: the same checks that gate saving a version. */
export async function validateSpec(spec: unknown): Promise<{ errors: string[] } | { error: string }> {
  await requireOrg();
  const res = await api<{ errors: string[] }>("/v1/validate", { method: "POST", body: { spec } });
  return res.ok ? { errors: res.data.errors } : { error: res.message };
}
