// Shapes returned by the Go API (services/api/harness_store.go).

export type EnvName = "dev" | "staging" | "production";
export const ENVIRONMENTS: EnvName[] = ["dev", "staging", "production"];

export type HarnessSummary = {
  id: string;
  name: string;
  description: string;
  revision: number;
  updatedAt: string;
  updatedBy: string | null;
  createdAt: string;
  latestVersion: number | null;
  environments: Partial<Record<EnvName, number>>;
};

export type VersionSummary = {
  number: number;
  message: string;
  sha256: string;
  createdBy: string | null;
  createdAt: string;
};

export type HarnessDetail = HarnessSummary & {
  draft: Record<string, unknown>;
  versions: VersionSummary[];
  environmentList: { name: EnvName; version: number; updatedBy: string | null; updatedAt: string }[];
};

export type BuildRecord = {
  id: string;
  version: number | null; // null: a build of the draft
  os: string;
  arch: string;
  docker: boolean;
  filename: string;
  sha256: string;
  size: number;
  signature: string;
  buildMs: number;
  createdBy: string | null;
  createdAt: string;
};

export type BuildLink = { build: BuildRecord; downloadUrl: string; signatureUrl: string; expiresAt: string; cached?: boolean };

// The builder's targets (builder/build.go); it rejects anything else.
export const BUILD_TARGETS = [
  { value: "linux/amd64", label: "Linux x86-64" },
  { value: "linux/arm64", label: "Linux ARM64" },
  { value: "darwin/arm64", label: "macOS Apple silicon" },
  { value: "darwin/amd64", label: "macOS Intel" },
  { value: "windows/amd64", label: "Windows x64" },
  { value: "windows/arm64", label: "Windows ARM64" },
] as const;

export type Version = VersionSummary & { spec: Record<string, unknown> };

export const PRESETS = [
  { id: "", label: "Defaults" },
  { id: "minimal", label: "Minimal" },
  { id: "research", label: "Research assistant" },
  { id: "coding", label: "Coding agent" },
  { id: "support", label: "Support agent" },
] as const;

// Top-level spec sections in builder order, for the version diff.
export const SECTIONS: { key: string; label: string }[] = [
  { key: "version", label: "Spec version" },
  { key: "name", label: "Name" },
  { key: "description", label: "Description" },
  { key: "server", label: "Identity & API" },
  { key: "model", label: "Model adapter" },
  { key: "prompt", label: "System prompt" },
  { key: "tools", label: "Tools" },
  { key: "skills", label: "Skills" },
  { key: "memory", label: "Memory" },
  { key: "sessions", label: "Sessions" },
  { key: "context", label: "Context management" },
  { key: "loop", label: "Agent loop" },
  { key: "subagents", label: "Sub-agents" },
  { key: "permissions", label: "Permissions & sandbox" },
  { key: "guardrails", label: "Guardrails" },
  { key: "hooks", label: "Hooks" },
  { key: "observability", label: "Observability" },
];
