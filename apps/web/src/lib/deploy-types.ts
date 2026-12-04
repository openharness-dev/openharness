// Shapes returned by the Go API (services/api/deploy_store.go).
import type { EnvName } from "./harness-types";

export type Connection = {
  id: string;
  provider: "aws";
  name: string;
  accountId: string;
  defaultRegion: string;
  roleArn: string | null;
  status: "pending" | "verified" | "failed";
  lastCheckedAt: string | null;
  lastError: string | null;
  deployments: number;
  createdBy: string | null;
  createdAt: string;
};

export type DeploymentStatus = "pending" | "provisioning" | "active" | "failed" | "destroying" | "destroyed";

export type Deployment = {
  id: string;
  harnessId: string;
  harnessName: string;
  environment: EnvName;
  version: number;
  connectionId: string;
  connectionName: string;
  region: string;
  instanceType: string;
  slug: string;
  status: DeploymentStatus;
  statusMessage: string;
  endpointUrl: string | null;
  lastHeartbeatAt: string | null;
  heartbeat: { version?: string; instanceId?: string; ready?: boolean; uptimeSeconds?: number } | null;
  outputs: {
    instanceId?: string;
    publicIp?: string;
    customerSecretName?: string;
    customerEnv?: string[];
  } | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EndpointKey = {
  id: string;
  label: string;
  prefix: string;
  createdBy: string | null;
  createdAt: string;
  revokedAt: string | null;
};

export type UsageDay = { day: string; requests: number; errors: number; tokensIn: number; tokensOut: number; p95Ms: number | null };

export type DeploymentDetail = Deployment & {
  events: { kind: string; message: string; actor: string | null; at: string }[];
  keys: EndpointKey[];
  usage: UsageDay[];
};

// Starter tier (Phase 2); the API rejects anything else.
export const INSTANCE_TYPES = [
  { value: "t4g.small", label: "t4g.small: 2 vCPU, 2 GB, ARM (Graviton)" },
  { value: "t4g.micro", label: "t4g.micro: 2 vCPU, 1 GB, ARM" },
  { value: "t4g.medium", label: "t4g.medium: 2 vCPU, 4 GB, ARM" },
  { value: "t3.small", label: "t3.small: 2 vCPU, 2 GB, x86-64" },
  { value: "t3.micro", label: "t3.micro: 2 vCPU, 1 GB, x86-64" },
  { value: "t3.medium", label: "t3.medium: 2 vCPU, 4 GB, x86-64" },
] as const;

export const AWS_REGIONS = [
  "us-east-1",
  "us-east-2",
  "us-west-2",
  "ca-central-1",
  "eu-west-1",
  "eu-west-2",
  "eu-central-1",
  "eu-north-1",
  "ap-south-1",
  "ap-southeast-1",
  "ap-southeast-2",
  "ap-northeast-1",
  "sa-east-1",
] as const;

export const statusPill: Record<DeploymentStatus, string> = {
  pending: "muted",
  provisioning: "muted",
  active: "ok",
  failed: "bad",
  destroying: "muted",
  destroyed: "muted",
};
