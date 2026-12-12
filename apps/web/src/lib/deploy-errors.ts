// Turns a failed deployment's raw message (a deploy step and the cloud
// provider's error, as the worker stored it) into something a person can act
// on: what kind of problem it is, what to do, and the cleaned-up details.

export type FailureKind = "permission" | "quota" | "capacity" | "other";

export type Failure = {
  kind: FailureKind;
  /** The deploy step that failed: provision, configure, dns, destroy… */
  step?: string;
  title: string;
  hint: string;
  /** For permission problems: the denied action and resource. */
  action?: string;
  resource?: string;
  /** The provider's message, without noise (encoded blobs, SDK prefixes). */
  detail: string;
};

const STEPS: Record<string, string> = {
  plan: "Preparing the deployment",
  connect: "Signing in to your cloud account",
  build: "Building the agent",
  provision: "Creating resources in your cloud account",
  dns: "Setting up the endpoint address",
  health: "Waiting for the agent to start",
  destroy: "Removing resources",
};

export function stepLabel(step?: string) {
  return step ? (STEPS[step] ?? step) : undefined;
}

export function cleanDetail(raw: string) {
  return raw
    .replace(/Encoded authorization failure message: [A-Za-z0-9_\-]+:?/g, "")
    .replace(/sdk-v2\/provider2\.go:\d+: sdk\.helper_schema: /g, "")
    .replace(/^\s*[+~-]\s+\S+ \S+ (creating|updating|deleting) \([^)]*\) error:\s*/, "")
    .replace(/,? ?provider=aws@[\d.]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function explainFailure(message: string): Failure {
  const m = /^([a-z_]+): ([\s\S]*)$/.exec(message.trim());
  const step = m?.[1];
  const detail = cleanDetail(m ? m[2] : message);

  const denied =
    /not authorized to perform: (\S+) on resource: (\S+)/.exec(detail) ??
    /AccessDenied\S*:? .*?not authorized to perform: (\S+)(?: on resource: (\S+))?/.exec(detail);
  if (denied || /UnauthorizedOperation|AccessDenied/.test(detail)) {
    const action = denied?.[1];
    const resource = denied?.[2]?.replace(/[.,]$/, "");
    return {
      kind: "permission",
      step,
      title: "Missing permission in your cloud account",
      hint: `The role OpenHarness uses in your account doesn't allow ${action ?? "this action"}${
        resource ? ` on ${resource}` : ""
      }. Update the OpenHarness stack in CloudFormation with the latest template (Cloud accounts → your account → Download the latest template), then Retry.`,
      action,
      resource,
      detail,
    };
  }
  if (/VcpuLimitExceeded|InstanceLimitExceeded|LimitExceeded|quota/i.test(detail)) {
    return {
      kind: "quota",
      step,
      title: "Your cloud account hit a limit",
      hint: "Ask AWS for a higher limit (Service Quotas in the AWS console), pick a smaller server, or remove deployments you don't need, then Retry.",
      detail,
    };
  }
  if (/InsufficientInstanceCapacity|Unsupported|not supported/i.test(detail)) {
    return {
      kind: "capacity",
      step,
      title: "That server size isn't available there right now",
      hint: "Remove this deployment and deploy again with another server size or region.",
      detail,
    };
  }
  return {
    kind: "other",
    step,
    title: "Deployment failed",
    hint: "Every step is safe to repeat: Retry continues from whatever already exists in your account.",
    detail,
  };
}
