import type { Metadata } from "next";
import Link from "next/link";
import Form from "next/form";
import { notFound } from "next/navigation";
import { api } from "@/lib/api";
import { diffLines, stableJson } from "@/lib/diff";
import { SECTIONS, type HarnessDetail, type Version } from "@/lib/harness-types";
import { requireOrg } from "@/lib/session";
import { Breadcrumb, BreadcrumbItem, Button, Select, SelectItem } from "@/components/carbon";

export const metadata: Metadata = { title: "Compare versions" };

type Side = "draft" | number;

function parseSide(v: string | undefined): Side | undefined {
  if (v === "draft") return "draft";
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

const label = (s: Side) => (s === "draft" ? "draft" : `v${s}`);

export default async function ComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { id } = await params;
  const q = await searchParams;
  const { org } = await requireOrg();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const res = await api<HarnessDetail>(`/v1/orgs/${org.id}/harnesses/${id}`);
  if (!res.ok) notFound();
  const h = res.data;
  const latest = h.versions[0]?.number;
  const from = parseSide(q.from) ?? (latest && latest > 1 ? latest - 1 : latest) ?? "draft";
  const to = parseSide(q.to) ?? "draft";

  async function load(side: Side): Promise<Record<string, unknown> | undefined> {
    if (side === "draft") return h.draft;
    const v = await api<Version>(`/v1/orgs/${org.id}/harnesses/${id}/versions/${side}`);
    return v.ok ? v.data.spec : undefined;
  }
  const [a, b] = await Promise.all([load(from), load(to)]);
  if (!a || !b) notFound();

  const keys = [...SECTIONS.map((s) => s.key), ...Object.keys({ ...a, ...b }).filter((k) => !SECTIONS.some((s) => s.key === k))];
  const sections = keys.map((key) => {
    const left = stableJson(a[key]);
    const right = stableJson(b[key]);
    return {
      key,
      label: SECTIONS.find((s) => s.key === key)?.label ?? key,
      changed: left !== right,
      lines: left === right ? [] : diffLines(left ? left.split("\n") : [], right ? right.split("\n") : []),
    };
  });
  const changed = sections.filter((s) => s.changed);
  const options: Side[] = ["draft", ...h.versions.map((v) => v.number)];

  return (
    <main className="page wide">
      <Breadcrumb className="crumbs">
        <BreadcrumbItem>
          <Link href="/harnesses">Harnesses</Link>
        </BreadcrumbItem>
        <BreadcrumbItem>
          <Link href={`/harnesses/${id}`}>{h.name}</Link>
        </BreadcrumbItem>
      </Breadcrumb>
      <h1 className="page-title">
        {label(from)} → {label(to)}
      </h1>
      <Form className="form-row compare-pick" action={`/harnesses/${id}/compare`}>
        <Select id="compare-from" labelText="From" name="from" defaultValue={String(from)}>
          {options.map((o) => (
            <SelectItem key={String(o)} value={String(o)} text={label(o)} />
          ))}
        </Select>
        <Select id="compare-to" labelText="To" name="to" defaultValue={String(to)}>
          {options.map((o) => (
            <SelectItem key={String(o)} value={String(o)} text={label(o)} />
          ))}
        </Select>
        <Button type="submit" kind="tertiary">
          Compare
        </Button>
      </Form>

      <p className="page-sub">
        {changed.length === 0
          ? "No differences."
          : `${changed.length} of ${sections.length} sections changed: ${changed.map((s) => s.label).join(", ")}.`}
      </p>

      {changed.map((s) => (
        <section key={s.key} className="card section diff">
          <h2>{s.label}</h2>
          <pre>
            {s.lines.map((l, i) => (
              <span key={i} className={`diff-${l.kind}`}>
                {l.kind === "add" ? "+ " : l.kind === "del" ? "- " : "  "}
                {l.text}
                {"\n"}
              </span>
            ))}
          </pre>
        </section>
      ))}
    </main>
  );
}
