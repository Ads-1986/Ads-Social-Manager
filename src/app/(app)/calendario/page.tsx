import Link from "next/link";
import { visibleBrands } from "../../../core/access";
import { POST_STATUSES, type PostStatus } from "../../../core/db/schema";
import { PLATFORMS, PLATFORM_LABELS, type Platform } from "../../../core/platforms";
import { listPosts } from "../../../core/posts";
import { localDay, toLocalInput } from "../../../core/time";
import { Filters } from "../../../components/filters";
import { PageHeader, STATUS_LABELS } from "../../../components/labels";
import { CalendarGrid, type CalendarItem } from "../../../components/calendar-grid";
import { requireCtx } from "../../server";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

type Params = { vista?: string; data?: string; brand?: string; piattaforma?: string; stato?: string };

export default async function Calendar({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await requireCtx();
  const params = await searchParams;
  const week = params.vista === "settimana";
  const today = localDay(new Date(), "Europe/Rome");
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(params.data ?? "") && !Number.isNaN(Date.parse(params.data!)) ? params.data! : today;
  const at = Date.parse(`${anchor}T00:00:00Z`);
  const monthStart = Date.parse(`${anchor.slice(0, 7)}-01T00:00:00Z`);
  const mondayOf = (t: number) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  const start = mondayOf(week ? at : monthStart);
  const next = new Date(monthStart);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const count = week ? 7 : Math.ceil((next.getTime() - start) / DAY / 7) * 7;
  const days = Array.from({ length: count }, (_, i) => iso(start + i * DAY));

  const brands = await visibleBrands(ctx.db, ctx.actor);
  const brandId = brands.some((b) => b.id === params.brand) ? params.brand : undefined;
  const posts = await listPosts(ctx, {
    brandId,
    platform: PLATFORMS.includes(params.piattaforma as Platform) ? (params.piattaforma as Platform) : undefined,
    status: POST_STATUSES.includes(params.stato as PostStatus) ? [params.stato as PostStatus] : undefined,
    from: new Date(start - 2 * DAY), to: new Date(start + (count + 2) * DAY), limit: 2000,
  });
  const byId = new Map(brands.map((b) => [b.id, b]));
  const items: CalendarItem[] = posts.flatMap((p) => {
    const brand = byId.get(p.brandId);
    if (!brand || !p.scheduledAt || (p.status === "cancelled" && params.stato !== "cancelled")) return [];
    const local = toLocalInput(p.scheduledAt, brand.timezone);
    return [{
      id: p.id, title: p.title, day: local.slice(0, 10), time: local.slice(11), status: p.status,
      brand: brand.name, color: brand.color, platforms: [...new Set(p.targets.map((t) => t.platform))],
      movable: ["draft", "in_review", "changes_requested", "approved"].includes(p.status),
    }];
  });

  const link = (data: string, vista = week ? "settimana" : "mese") => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
    q.set("data", data);
    q.set("vista", vista);
    return `/calendario?${q}`;
  };
  const move = (by: number) => {
    if (week) return iso(at + by * 7 * DAY);
    const d = new Date(monthStart);
    d.setUTCMonth(d.getUTCMonth() + by);
    return d.toISOString().slice(0, 10);
  };
  const title = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" }).format(at);

  return (
    <>
      <PageHeader title="Calendario">
        <Link className="btn btn-primary" href={`/post/nuovo${brandId ? `?brand=${brandId}` : ""}`}>Nuovo post</Link>
      </PageHeader>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link className="btn btn-sm" href={link(move(-1))} aria-label="Periodo precedente">←</Link>
        <span className="min-w-36 text-center font-semibold capitalize">{title}</span>
        <Link className="btn btn-sm" href={link(move(1))} aria-label="Periodo successivo">→</Link>
        <Link className="btn btn-sm" href={link(today)}>Oggi</Link>
        <span className="flex" role="group" aria-label="Vista">
          <Link className={`btn btn-sm ${week ? "" : "btn-primary"}`} aria-current={!week} href={link(anchor, "mese")}>Mese</Link>
          <Link className={`btn btn-sm ${week ? "btn-primary" : ""}`} aria-current={week} href={link(anchor, "settimana")}>Settimana</Link>
        </span>
        <Filters filters={[
          { name: "brand", label: "Brand", all: "Tutti i brand", options: brands.map((b) => [b.id, b.name]) },
          { name: "piattaforma", label: "Piattaforma", all: "Tutte le piattaforme", options: PLATFORMS.map((p) => [p, PLATFORM_LABELS[p]]) },
          { name: "stato", label: "Stato", all: "Tutti gli stati", options: POST_STATUSES.map((s) => [s, STATUS_LABELS[s]]) },
        ]} />
      </div>
      <CalendarGrid days={days} items={items} month={week ? null : anchor.slice(0, 7)} today={today} />
    </>
  );
}
