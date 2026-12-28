/** Azioni di una persona sugli invii: pubblicazione assistita, controlli e nuovi tentativi. */
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { requireUi, visibleBrands, type Ctx } from "./access";
import { audit } from "./audit";
import type { Tx } from "./db";
import { brands, postTargets, posts, publishJobs, socialAccounts } from "./db/schema";
import { conflict, invalid, notFound } from "./errors";
import type { Platform } from "./platforms";
import { loadDetails, lockPost, refreshStatus, type PostDetail, type TargetView } from "./posts";

export type ManualItem = {
  post: PostDetail; target: TargetView;
  brand: { id: string; name: string; color: string; timezone: string; myRole: "editor" | "approver" };
};

async function itemsIn(ctx: Ctx, statuses: ("awaiting_manual" | "failed" | "needs_check")[],
  filter: { brandId?: string; platform?: Platform } = {}): Promise<ManualItem[]> {
  const allowed = (await visibleBrands(ctx.db, ctx.actor)).filter((b) => !filter.brandId || b.id === filter.brandId);
  if (allowed.length === 0) return [];
  const where = [inArray(postTargets.status, statuses), inArray(posts.brandId, allowed.map((b) => b.id))];
  if (filter.platform) where.push(eq(socialAccounts.platform, filter.platform));
  const rows = await ctx.db.select({ targetId: postTargets.id, post: posts }).from(postTargets)
    .innerJoin(posts, eq(posts.id, postTargets.postId))
    .innerJoin(socialAccounts, eq(socialAccounts.id, postTargets.accountId))
    .where(and(...where)).orderBy(asc(posts.scheduledAt), asc(postTargets.id)).limit(500);
  const unique = [...new Map(rows.map((r) => [r.post.id, r.post])).values()];
  const details = new Map((await loadDetails(ctx.db, unique)).map((p) => [p.id, p]));
  return rows.map((r) => {
    const post = details.get(r.post.id)!;
    const b = allowed.find((x) => x.id === post.brandId)!;
    return {
      post, target: post.targets.find((t) => t.id === r.targetId)!,
      brand: { id: b.id, name: b.name, color: b.color, timezone: b.timezone, myRole: b.myRole },
    };
  });
}

/** Elenco "Da pubblicare", dal più urgente. */
export const listAwaiting = (ctx: Ctx, filter: { brandId?: string; platform?: Platform } = {}) =>
  itemsIn(ctx, ["awaiting_manual"], filter);

export const listProblems = (ctx: Ctx, filter: { brandId?: string } = {}) => itemsIn(ctx, ["failed", "needs_check"], filter);

export async function countAwaiting(ctx: Ctx): Promise<number> {
  const ids = (await visibleBrands(ctx.db, ctx.actor)).map((b) => b.id);
  if (ids.length === 0) return 0;
  const [row] = await ctx.db.select({ n: count() }).from(postTargets).innerJoin(posts, eq(posts.id, postTargets.postId))
    .innerJoin(brands, eq(brands.id, posts.brandId))
    .where(and(eq(postTargets.status, "awaiting_manual"), inArray(posts.brandId, ids)));
  return row!.n;
}

async function withTarget(
  ctx: Ctx, targetId: string,
  fn: (tx: Tx, args: { target: typeof postTargets.$inferSelect; post: typeof posts.$inferSelect; approver: () => Promise<void> }) => Promise<string>,
) {
  requireUi(ctx.actor);
  await ctx.db.transaction(async (tx) => {
    const [ref] = await tx.select({ postId: postTargets.postId }).from(postTargets).where(eq(postTargets.id, targetId));
    if (!ref) throw notFound("Invio");
    const { post, brand } = await lockPost(tx, ctx.actor, ref.postId);
    const [target] = await tx.select().from(postTargets).where(eq(postTargets.id, targetId));
    if (!target) throw notFound("Invio");
    const approver = async () => { await lockPost(tx, ctx.actor, ref.postId, "approver"); };
    const action = await fn(tx, { target, post, approver });
    await refreshStatus(tx, post.id);
    await audit(tx, ctx.actor, { action, entity: "target", entityId: targetId, brandId: brand.id });
  });
}

function cleanUrl(url: string | undefined | null): string | null {
  if (!url?.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error();
    return parsed.toString().slice(0, 2000);
  } catch {
    throw invalid("L'indirizzo del post non è valido: deve iniziare con https://");
  }
}

export async function markPublished(ctx: Ctx, targetId: string, url?: string | null): Promise<void> {
  const link = cleanUrl(url);
  await withTarget(ctx, targetId, async (tx, { target, approver }) => {
    // Confermare un invio dall'esito dubbio spetta a chi approva.
    if (target.status === "needs_check") await approver();
    else if (target.status !== "awaiting_manual") throw conflict("Questo invio non è in attesa di conferma.");
    await tx.update(postTargets).set({ status: "published", url: link, publishedAt: new Date(), error: null, attemptToken: null })
      .where(eq(postTargets.id, targetId));
    return "target.mark_published";
  });
}

export async function skipTarget(ctx: Ctx, targetId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw invalid("Indica il motivo.");
  await withTarget(ctx, targetId, async (tx, { target, approver }) => {
    if (target.status === "needs_check" || target.status === "failed") await approver();
    else if (target.status !== "awaiting_manual") throw conflict("Questo invio non si può saltare.");
    await tx.update(postTargets).set({ status: "skipped", note: reason.trim().slice(0, 1000), attemptToken: null })
      .where(eq(postTargets.id, targetId));
    return "target.skip";
  });
}

/** Nuovo invio deciso da un approvatore, per errori o esiti dubbi. */
export async function retryTarget(ctx: Ctx, targetId: string): Promise<void> {
  await withTarget(ctx, targetId, async (tx, { target, post, approver }) => {
    await approver();
    if (target.status !== "failed" && target.status !== "needs_check") throw conflict("Questo invio non è da riprovare.");
    if (post.approvedVersion !== post.version) throw conflict("Il post va approvato di nuovo.");
    const now = new Date();
    await tx.update(postTargets).set({ status: "pending", error: null, attemptToken: null }).where(eq(postTargets.id, targetId));
    await tx.delete(publishJobs).where(eq(publishJobs.targetId, targetId));
    await tx.insert(publishJobs).values({ targetId, runAt: now, dueAt: now });
    return "target.retry";
  });
}
