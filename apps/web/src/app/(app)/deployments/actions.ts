"use server";
import { revalidatePath } from "next/cache";
import { api } from "@/lib/api";
import type { Connection, Deployment, EndpointKey } from "@/lib/deploy-types";
import { requireOrg } from "@/lib/session";

// Every change goes through the Go API, which checks the caller's role per
// environment and the org; these actions shape requests and responses.

type Result = { error?: string } | undefined;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function orgBase() {
  const { org } = await requireOrg();
  return `/v1/orgs/${org.id}`;
}
function id(v: string) {
  if (!ID.test(v)) throw new Error("bad id");
  return v;
}

export async function createConnection(name: string, accountId: string, defaultRegion: string): Promise<{ error?: string; id?: string }> {
  const res = await api<Connection>(`${await orgBase()}/connections`, { method: "POST", body: { name, accountId, defaultRegion } });
  if (!res.ok) return { error: res.message };
  revalidatePath("/cloud-accounts");
  return { id: res.data.id };
}

export async function connectionTemplate(connectionId: string): Promise<{ error?: string; template?: string; filename?: string; stackName?: string }> {
  const res = await api<{ template: string; filename: string; stackName: string }>(`${await orgBase()}/connections/${id(connectionId)}/template`);
  return res.ok ? res.data : { error: res.message };
}

export async function verifyConnection(connectionId: string, roleArn: string): Promise<{ error?: string; connection?: Connection }> {
  const res = await api<Connection>(`${await orgBase()}/connections/${id(connectionId)}/verify`, {
    method: "POST",
    body: { roleArn },
    timeoutMs: 30_000,
  });
  if (!res.ok) return { error: res.message };
  revalidatePath("/cloud-accounts");
  return { connection: res.data };
}

/** Rename a connection or change its default region (the API re-checks the
 *  existing role in a new region straight away). */
export async function updateConnection(
  connectionId: string,
  changes: { name?: string; defaultRegion?: string },
): Promise<{ error?: string; connection?: Connection }> {
  const res = await api<Connection>(`${await orgBase()}/connections/${id(connectionId)}`, {
    method: "PATCH",
    body: changes,
    timeoutMs: 30_000,
  });
  if (!res.ok) return { error: res.message };
  revalidatePath("/cloud-accounts");
  return { connection: res.data };
}

export async function deleteConnection(connectionId: string): Promise<Result> {
  const res = await api(`${await orgBase()}/connections/${id(connectionId)}`, { method: "DELETE" });
  if (!res.ok) return { error: res.message };
  revalidatePath("/cloud-accounts");
}

export async function createDeployment(
  harnessId: string,
  input: { environment: string; connectionId: string; region: string; instanceType: string },
): Promise<{ error?: string; deployment?: Deployment; apiKey?: string }> {
  const res = await api<{ deployment: Deployment; apiKey: string }>(`${await orgBase()}/harnesses/${id(harnessId)}/deployments`, {
    method: "POST",
    body: input,
  });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/harnesses/${harnessId}`);
  revalidatePath("/deployments");
  return res.data;
}

export async function destroyDeployment(deploymentId: string): Promise<Result> {
  const res = await api(`${await orgBase()}/deployments/${id(deploymentId)}`, { method: "DELETE" });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/deployments/${deploymentId}`);
  revalidatePath("/deployments");
}

export async function retryDeployment(deploymentId: string): Promise<Result> {
  const res = await api(`${await orgBase()}/deployments/${id(deploymentId)}/retry`, { method: "POST" });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/deployments/${deploymentId}`);
}

export async function createEndpointKey(deploymentId: string, label: string): Promise<{ error?: string; key?: EndpointKey; apiKey?: string }> {
  const res = await api<{ key: EndpointKey; apiKey: string }>(`${await orgBase()}/deployments/${id(deploymentId)}/keys`, {
    method: "POST",
    body: { label },
  });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/deployments/${deploymentId}`);
  return res.data;
}

export async function revokeEndpointKey(deploymentId: string, keyId: string): Promise<Result> {
  const res = await api(`${await orgBase()}/deployments/${id(deploymentId)}/keys/${id(keyId)}`, { method: "DELETE" });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/deployments/${deploymentId}`);
}
