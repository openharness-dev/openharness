import { forwardToPreview } from "@/lib/preview-proxy";

// A running test instance's OpenAI-compatible API, including its streamed
// chat (see src/lib/preview-proxy.ts).
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(request: Request, { params }: Ctx) {
  const { path } = await params;
  return forwardToPreview(request, "/preview/" + path.map(encodeURIComponent).join("/"));
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
