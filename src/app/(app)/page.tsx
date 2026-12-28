import Link from "next/link";
import { overview, type BrandOverview } from "../../core/overview";
import { localDay } from "../../core/time";
import type { PostStatus } from "../../core/db/schema";
import { BrandDot, Empty, PageHeader, STATUS_LABELS } from "../../components/labels";
import { requireCtx } from "../server";

const SEGMENTS: [PostStatus, string][] = [
  ["published", "bg-good"], ["approved", "bg-info"], ["publishing", "bg-info"], ["in_review", "bg-warn"],
  ["changes_requested", "bg-warn"], ["draft", "bg-muted"], ["partially_published", "bg-bad"], ["failed", "bg-bad"],
];

const PLURALS: Partial<Record<PostStatus, string>> = {
  draft: "bozze", approved: "approvati", published: "pubblicati", failed: "falliti",
  partially_published: "pubblicati in parte", cancelled: "annullati",
};
const countLabel = (status: PostStatus, n: number) =>
  `${n} ${(n > 1 && PLURALS[status]) || STATUS_LABELS[status].toLowerCase()}`;

const shift = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthName = (month: string) =>
  new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

function PlanBar({ brand }: { brand: BrandOverview }) {
  if (brand.monthTotal === 0) {
    return <span className="text-muted">{brand.hasPlan ? "Piano senza post in questo mese" : "Nessun piano"}</span>;
  }
  const parts = SEGMENTS.filter(([s]) => brand.month[s]);
  const summary = parts.map(([s]) => countLabel(s, brand.month[s]!)).join(", ");
  return (
    <div className="min-w-48">
      <div className="flex h-2 overflow-hidden rounded-full bg-line" role="img" aria-label={summary}>
        {parts.map(([s, color]) => <span key={s} className={color} style={{ width: `${(100 * brand.month[s]!) / brand.monthTotal}%` }} />)}
      </div>
      <p className="mt-1 text-xs text-muted">{brand.monthTotal} post · {summary}</p>
    </div>
  );
}

function Count({ value, tone, href, label }: { value: number; tone: string; href: string; label: string }) {
  if (!value) return <span className="text-muted" aria-label={`${label}: 0`}>–</span>;
  return <Link href={href} className={`font-bold underline ${tone}`} aria-label={`${label}: ${value}`}>{value}</Link>;
}

export default async function Overview({ searchParams }: { searchParams: Promise<{ mese?: string }> }) {
  const ctx = await requireCtx();
  const { mese } = await searchParams;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(mese ?? "") ? mese! : localDay(new Date(), "Europe/Rome").slice(0, 7);
  const brands = await overview(ctx, month);
  const total = (key: "toApprove" | "problems" | "awaiting" | "expiring") => brands.reduce((n, b) => n + b[key], 0);
  const columns = (b: BrandOverview) => [
    { label: "Da approvare", value: b.toApprove, tone: "text-warn", href: `/approvazioni?brand=${b.id}` },
    { label: "Falliti", value: b.problems, tone: "text-bad", href: `/approvazioni?brand=${b.id}#problemi` },
    { label: "Da pubblicare", value: b.awaiting, tone: "text-info", href: `/da-pubblicare?brand=${b.id}` },
    { label: "Accessi in scadenza", value: b.expiring, tone: "text-bad", href: `/account?brand=${b.id}` },
  ];

  return (
    <>
      <PageHeader title="Panoramica">
        <Link className="btn btn-sm" href={`/?mese=${shift(month, -1)}`} aria-label="Mese precedente">←</Link>
        <span className="min-w-32 text-center font-semibold capitalize">{monthName(month)}</span>
        <Link className="btn btn-sm" href={`/?mese=${shift(month, 1)}`} aria-label="Mese successivo">→</Link>
      </PageHeader>
      <dl className="card mb-4 grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
        {([["Da approvare", total("toApprove")], ["Invii falliti", total("problems")],
          ["Da pubblicare a mano", total("awaiting")], ["Accessi in scadenza", total("expiring")]] as const).map(([label, n]) => (
          <div key={label} className="px-4 py-3">
            <dt className="text-xs font-semibold text-muted">{label}</dt>
            <dd className="font-display text-2xl">{n}</dd>
          </div>
        ))}
      </dl>
      {brands.length === 0 && <Empty>Nessun brand assegnato.</Empty>}

      {brands.length > 0 && (
        <div className="card hidden overflow-x-auto md:block">
          <table className="table">
            <thead>
              <tr><th>Brand</th><th>Piano del mese</th><th>Da approvare</th><th>Falliti</th><th>Da pubblicare</th><th>Scadenze</th></tr>
            </thead>
            <tbody>
              {brands.map((b) => (
                <tr key={b.id}>
                  <th scope="row" className="!normal-case !tracking-normal">
                    <Link href={`/calendario?brand=${b.id}&data=${month}-01`} className="flex items-center gap-2 text-sm text-ink hover:underline">
                      <BrandDot color={b.color} /> {b.name}
                    </Link>
                    <span className="ml-[18px] text-[11px] font-normal">{b.accounts} account</span>
                  </th>
                  <td><PlanBar brand={b} /></td>
                  {columns(b).map((c) => <td key={c.label} className="text-center"><Count {...c} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ul className="space-y-2 md:hidden">
        {brands.map((b) => (
          <li key={b.id} className="card p-3">
            <Link href={`/calendario?brand=${b.id}&data=${month}-01`} className="mb-2 flex items-center gap-2 font-bold">
              <BrandDot color={b.color} /> {b.name}
            </Link>
            <PlanBar brand={b} />
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {columns(b).filter((c) => c.value).map((c) => (
                <Link key={c.label} href={c.href} className={`font-bold underline ${c.tone}`}>{c.value} {c.label.toLowerCase()}</Link>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
