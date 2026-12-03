"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api } from "@/lib/api";
import type { EnvName, HarnessSummary, VersionSummary } from "@/lib/harness-types";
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
