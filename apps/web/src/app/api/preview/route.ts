import { forwardToPreview } from "@/lib/preview-proxy";

// Starts a test instance (see src/lib/preview-proxy.ts).
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return forwardToPreview(request, "/api/preview");
}
