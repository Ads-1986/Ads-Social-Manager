import { and, count, eq, gte, inArray, lt } from "drizzle-orm";
import { requireBrand, visibleBrands, type Ctx } from "./access";
import { plans, postTargets, posts, socialAccounts, type PostStatus } from "./db/schema";
import { findPlan } from "./plans";
import { localDay, parseSchedule } from "./time";

export const EXPIRY_WARNING_DAYS = 14;

export function monthRange(month: string, timeZone: string): { from: Date; to: Date; first: string; last: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from: parseSchedule(`${month}-01T12:00`, timeZone), to: parseSchedule(`${next}-01T12:00`, timeZone),
    first: `${month}-01`, last: `${month}-${last}`,
  };
}

/** Inizio e fine del mese nel fuso del brand (mezzanotte locale). */
export function monthBounds(month: string, timeZone: string) {
  const range = monthRange(month, timeZone);
  const midnight = (noon: Date) => new Date(noon.getTime() - 12 * 3_600_000);
  return { ...range, from: midnight(range.from), to: midnight(range.to) };
}

export type BrandOverview = {
  id: string; name: string; slug: string; color: string; timezone: string;
  month: Partial<Record<PostStatus, number>>; monthTotal: number; hasPlan: boolean;
  toApprove: number; problems: number; awaiting: number; accounts: number; expiring: number;
};

export async function overview(ctx: Ctx, month?: string, now = new Date()): Promise<BrandOverview[]> {
  const brands = await visibleBrands(ctx.db, ctx.actor);
  if (brands.length === 0) return [];
  const ids = brands.map((b) => b.id);
  const current = month ?? localDay(now, "Europe/Rome").slice(0, 7);

  const review = await ctx.db.select({ brandId: posts.brandId, n: count() }).from(posts)
    .where(and(inArray(posts.brandId, ids), eq(posts.status, "in_review"))).groupBy(posts.brandId);
  const targets = await ctx.db.select({ brandId: posts.brandId, status: postTargets.status, n: count() }).from(postTargets)
    .innerJoin(posts, eq(posts.id, postTargets.postId))
    .where(and(inArray(posts.brandId, ids), inArray(postTargets.status, ["failed", "needs_check", "awaiting_manual"])))
    .groupBy(posts.brandId, postTargets.status);
  const accounts = await ctx.db.select().from(socialAccounts)
    .where(and(inArray(socialAccounts.brandId, ids), eq(socialAccounts.status, "active")));
  // Margine di un giorno per i fusi; il conteggio esatto usa il giorno locale del brand.
  const range = monthRange(current, "UTC");
  const monthPosts = await ctx.db.select({ brandId: posts.brandId, status: posts.status, at: posts.scheduledAt }).from(posts)
    .where(and(inArray(posts.brandId, ids), gte(posts.scheduledAt, new Date(range.from.getTime() - 2 * 86_400_000)),
      lt(posts.scheduledAt, new Date(range.to.getTime() + 2 * 86_400_000))));
  const planRows = await ctx.db.select().from(plans).where(inArray(plans.brandId, ids));
  const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * 86_400_000);

  return brands.map((b) => {
    const mine = monthPosts.filter((p) => p.brandId === b.id && p.status !== "cancelled" && localDay(p.at!, b.timezone).startsWith(current));
    const byStatus: Partial<Record<PostStatus, number>> = {};
    for (const p of mine) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
    const t = (status: string) => targets.find((x) => x.brandId === b.id && x.status === status)?.n ?? 0;
    const own = accounts.filter((a) => a.brandId === b.id);
    return {
      id: b.id, name: b.name, slug: b.slug, color: b.color, timezone: b.timezone, month: byStatus, monthTotal: mine.length,
      hasPlan: planRows.some((p) => p.brandId === b.id && p.periodStart <= `${current}-31` && p.periodEnd >= `${current}-01`),
      toApprove: review.find((r) => r.brandId === b.id)?.n ?? 0,
      problems: t("failed") + t("needs_check"), awaiting: t("awaiting_manual"),
      accounts: own.length, expiring: own.filter((a) => a.expiresAt && a.expiresAt < soon).length,
    };
  });
}

export async function planStatus(ctx: Ctx, brandId: string, opts: { planRef?: string; month?: string }) {
  const { brand } = await requireBrand(ctx.db, ctx.actor, brandId);
  const where = [eq(posts.brandId, brandId)];
  let plan;
  if (opts.planRef) {
    plan = await findPlan(ctx, brandId, opts.planRef);
    if (!plan) return { brand: brand.name, plan: null, total: 0, by_status: {} };
    where.push(eq(posts.planId, plan.id));
  } else {
    const { from, to } = monthBounds(opts.month ?? localDay(new Date(), brand.timezone).slice(0, 7), brand.timezone);
    where.push(gte(posts.scheduledAt, from), lt(posts.scheduledAt, to));
  }
  const rows = await ctx.db.select({ status: posts.status, n: count() }).from(posts).where(and(...where)).groupBy(posts.status);
  return {
    brand: brand.name,
    plan: plan ? { external_ref: plan.externalRef, title: plan.title, period: [plan.periodStart, plan.periodEnd] } : null,
    total: rows.reduce((s, r) => s + r.n, 0),
    by_status: Object.fromEntries(rows.map((r) => [r.status, r.n])),
  };
}
