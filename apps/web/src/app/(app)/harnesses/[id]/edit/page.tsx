import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import type { HarnessDetail } from "@/lib/harness-types";
import { can, requireOrg } from "@/lib/session";
import { Alert } from "@/components/form";
import { Page } from "@/components/carbon";
import { HarnessEditor } from "@/components/editor/editor";
import type { Catalog } from "@/components/editor/fields";
import "@/components/editor/editor.css";

export const metadata: Metadata = { title: "Editor" };

export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { org, role } = await requireOrg();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [h, catalog] = await Promise.all([
    api<HarnessDetail>(`/v1/orgs/${org.id}/harnesses/${id}`),
    api<Catalog>("/v1/catalog"),
  ]);
  if (!h.ok && h.status === 404) notFound();
  if (!h.ok || !catalog.ok) {
    return (
      <Page narrow>
        <Alert>Couldn&apos;t open the editor: {!h.ok ? h.message : !catalog.ok ? catalog.message : ""}</Alert>
      </Page>
    );
  }
  return (
    <HarnessEditor
      // A new revision (e.g. after "Load their draft") remounts with fresh state.
      key={h.data.revision}
      harness={{ id: h.data.id, name: h.data.name, revision: h.data.revision, canWrite: can(role, { harness: ["write"] }) }}
      draft={h.data.draft}
      catalog={catalog.data}
    />
  );
}
