import { and, asc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { requireBrand, requireUi, visibleBrands, type Actor, type Brand, type Ctx } from "./access";
import { audit } from "./audit";
import type { Db, Tx } from "./db";
import {
  media, plans, POST_FORMATS, postMedia, postTargets, posts, publishJobs, socialAccounts,
  type PostFormat, type PostStatus,
} from "./db/schema";
import { AppError, conflict, invalid, notFound } from "./errors";
import type { Platform } from "./platforms";
import { hasErrors, validatePost, type Issue, type ValidationTarget } from "./validation";

export type Post = typeof posts.$inferSelect;
export type Target = typeof postTargets.$inferSelect;
export type TargetView = Target & {
  accountName: string; platform: Platform; provider: "simulated" | "telegram" | "assisted";
  accountStatus: "active" | "disabled"; expiresAt: Date | null;
};
export type PostDetail = Post & { media: (typeof media.$inferSelect)[]; targets: TargetView[] };

export type TargetInput = { accountId: string; body?: string | null; options?: Record<string, string> };
export type PostInput = {
  title: string; body?: string; format: PostFormat; scheduledAt: Date | null;
  mediaIds?: string[]; targets?: TargetInput[];
};
export type PostExtra = { planId?: string | null; externalRef?: string | null };

const MAX_TEXT = 100_000;

export async function loadDetails(db: Db | Tx, rows: Post[]): Promise<PostDetail[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((p) => p.id);
  const mediaRows = await db.select({ postId: postMedia.postId, media }).from(postMedia)
    .innerJoin(media, eq(media.id, postMedia.mediaId)).where(inArray(postMedia.postId, ids)).orderBy(asc(postMedia.position));
  const targetRows = await db.select({ target: postTargets, account: socialAccounts }).from(postTargets)
    .innerJoin(socialAccounts, eq(socialAccounts.id, postTargets.accountId))
    .where(inArray(postTargets.postId, ids)).orderBy(asc(socialAccounts.platform), asc(socialAccounts.name), asc(socialAccounts.id));
  return rows.map((post) => ({
    ...post,
    media: mediaRows.filter((m) => m.postId === post.id).map((m) => m.media),
    targets: targetRows.filter((t) => t.target.postId === post.id).map(({ target, account }) => ({
      ...target, accountName: account.name, platform: account.platform, provider: account.provider,
      accountStatus: account.status, expiresAt: account.expiresAt,
    })),
  }));
}

/** Carica e blocca un post, controllando l'accesso al brand. */
export async function lockPost(tx: Tx, actor: Actor, postId: string, minimum: "editor" | "approver" = "editor") {
  const [found] = await tx.select({ brandId: posts.brandId }).from(posts).where(eq(posts.id, postId));
  if (!found) throw notFound("Post");
  const { brand } = await requireBrand(tx, actor, found.brandId, minimum).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") throw notFound("Post");
    throw error;
  });
  const [post] = await tx.select().from(posts).where(eq(posts.id, postId)).for("update");
  if (!post) throw notFound("Post");
  return { post, brand };
}

export async function getPost(ctx: Ctx, postId: string): Promise<PostDetail> {
  const [post] = await ctx.db.select().from(posts).where(eq(posts.id, postId));
  if (!post) throw notFound("Post");
  await requireBrand(ctx.db, ctx.actor, post.brandId).catch(() => { throw notFound("Post"); });
  return (await loadDetails(ctx.db, [post]))[0]!;
}

export type PostFilter = {
  brandId?: string; planId?: string; status?: PostStatus[]; platform?: Platform; from?: Date; to?: Date; limit?: number; offset?: number;
};

export async function listPosts(ctx: Ctx, filter: PostFilter = {}): Promise<PostDetail[]> {
  let brandIds: string[];
  if (filter.brandId) {
    await requireBrand(ctx.db, ctx.actor, filter.brandId);
    brandIds = [filter.brandId];
  } else {
    brandIds = (await visibleBrands(ctx.db, ctx.actor)).map((b) => b.id);
  }
  if (brandIds.length === 0) return [];
  const where = [inArray(posts.brandId, brandIds)];
  if (filter.planId) where.push(eq(posts.planId, filter.planId));
  if (filter.status?.length) where.push(inArray(posts.status, filter.status));
  if (filter.from) where.push(gte(posts.scheduledAt, filter.from));
  if (filter.to) where.push(lt(posts.scheduledAt, filter.to));
  if (filter.platform) {
    where.push(inArray(posts.id, ctx.db.select({ id: postTargets.postId }).from(postTargets)
      .innerJoin(socialAccounts, eq(socialAccounts.id, postTargets.accountId))
      .where(eq(socialAccounts.platform, filter.platform))));
  }
  const rows = await ctx.db.select().from(posts).where(and(...where)).orderBy(asc(posts.scheduledAt), asc(posts.id))
    .limit(Math.min(filter.limit ?? 500, 2000)).offset(filter.offset ?? 0);
  return loadDetails(ctx.db, rows);
}

// ---------- validazione ----------

const asValidationTarget = (t: TargetView): ValidationTarget => ({
  accountId: t.accountId, accountName: t.accountName, platform: t.platform, provider: t.provider,
  status: t.accountStatus, expiresAt: t.expiresAt, body: t.body,
});

const OVERLAP_MS = 15 * 60_000;

async function overlapWarnings(db: Db | Tx, post: PostDetail): Promise<Issue[]> {
  if (!post.scheduledAt || post.targets.length === 0) return [];
  const t = post.scheduledAt.getTime();
  const rows = await db.select({ accountId: postTargets.accountId, title: posts.title }).from(posts)
    .innerJoin(postTargets, eq(postTargets.postId, posts.id))
    .where(and(
      eq(posts.brandId, post.brandId), ne(posts.id, post.id), ne(posts.status, "cancelled"),
      gte(posts.scheduledAt, new Date(t - OVERLAP_MS)), lt(posts.scheduledAt, new Date(t + OVERLAP_MS)),
      inArray(postTargets.accountId, post.targets.map((x) => x.accountId)),
    ));
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.accountId) && seen.add(r.accountId)).map((r) => ({
    level: "warning" as const, code: "overlap", accountId: r.accountId,
    message: `${post.targets.find((x) => x.accountId === r.accountId)!.accountName}: "${r.title}" esce a meno di 15 minuti.`,
  }));
}

export async function issuesFor(db: Db | Tx, post: PostDetail, now = new Date()): Promise<Issue[]> {
  const issues = validatePost({
    title: post.title, body: post.body, format: post.format, scheduledAt: post.scheduledAt, now,
    media: post.media.map((m) => ({ ...m, name: m.originalName })),
    targets: post.targets.map(asValidationTarget),
  });
  return [...issues, ...(await overlapWarnings(db, post))];
}

export async function getPostIssues(ctx: Ctx, postId: string): Promise<Issue[]> {
  const post = await getPost(ctx, postId);
  // Per i post già usciti la data passata non è un problema.
  const now = ["approved", "publishing", "published", "partially_published", "failed"].includes(post.status) ? new Date(0) : new Date();
  return issuesFor(ctx.db, post, now);
}

/** Controlli su un post non ancora salvato (composer). */
export async function previewIssues(ctx: Ctx, brandId: string, input: PostInput, postId?: string): Promise<Issue[]> {
  await requireBrand(ctx.db, ctx.actor, brandId);
  const mediaIds = input.mediaIds ?? [];
  const mediaRows = mediaIds.length
    ? await ctx.db.select().from(media).where(and(eq(media.brandId, brandId), inArray(media.id, mediaIds))) : [];
  const accounts = input.targets?.length
    ? await ctx.db.select().from(socialAccounts).where(and(eq(socialAccounts.brandId, brandId),
        inArray(socialAccounts.id, input.targets.map((t) => t.accountId)))) : [];
  const targets = (input.targets ?? []).flatMap((t) => {
    const a = accounts.find((x) => x.id === t.accountId);
    return a ? [{ accountId: a.id, accountName: a.name, platform: a.platform, provider: a.provider, accountStatus: a.status,
      expiresAt: a.expiresAt, body: t.body?.trim() ? t.body : null }] : [];
  });
  const draft = {
    id: postId ?? "", brandId, title: input.title, body: input.body ?? "", format: input.format, scheduledAt: input.scheduledAt,
    media: mediaIds.flatMap((id) => mediaRows.filter((m) => m.id === id)), targets,
  } as unknown as PostDetail;
  return issuesFor(ctx.db, draft);
}

// ---------- scrittura ----------

type Normalized = {
  title: string; body: string; format: PostFormat; scheduledAt: Date | null;
  mediaIds: string[]; targets: { accountId: string; body: string | null; options: Record<string, string> }[];
};

/** Controlli di integrità: tutto ciò che viene salvato appartiene al brand. */
async function normalize(tx: Tx, brandId: string, input: PostInput): Promise<Normalized> {
  const title = input.title.trim();
  const body = input.body ?? "";
  if (!title) throw invalid("Il titolo è obbligatorio.");
  if (title.length > 300 || body.length > MAX_TEXT) throw invalid("Titolo o testo troppo lungo.");
  if (!POST_FORMATS.includes(input.format)) throw invalid("Formato sconosciuto.");
  if (input.scheduledAt && Number.isNaN(input.scheduledAt.getTime())) throw invalid("Data non valida.");
  const mediaIds = input.mediaIds ?? [];
  if (mediaIds.length > 40) throw invalid("Troppi media.");
  if (mediaIds.length) {
    const rows = await tx.select({ id: media.id }).from(media).where(and(eq(media.brandId, brandId), inArray(media.id, mediaIds)));
    if (rows.length !== new Set(mediaIds).size) throw invalid("Media non presente in questo brand.");
  }
  const targets = (input.targets ?? []).map((t) => ({
    accountId: t.accountId, body: t.body?.trim() ? t.body : null, options: t.options ?? {},
  }));
  if (targets.some((t) => (t.body?.length ?? 0) > MAX_TEXT)) throw invalid("Testo troppo lungo.");
  const accountIds = targets.map((t) => t.accountId);
  if (new Set(accountIds).size !== accountIds.length) throw invalid("Un account è indicato due volte.");
  if (accountIds.length) {
    const rows = await tx.select({ id: socialAccounts.id }).from(socialAccounts)
      .where(and(eq(socialAccounts.brandId, brandId), inArray(socialAccounts.id, accountIds)));
    if (rows.length !== accountIds.length) throw invalid("Account non presente in questo brand.");
  }
  return { title, body, format: input.format, scheduledAt: input.scheduledAt, mediaIds, targets };
}

const sortKeys = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

const fingerprint = (p: Normalized) => JSON.stringify([
  p.title, p.body, p.format, p.scheduledAt?.getTime() ?? null, p.mediaIds,
  [...p.targets].sort((a, b) => a.accountId.localeCompare(b.accountId)).map((t) => [t.accountId, t.body, sortKeys(t.options)]),
]);

async function writeChildren(tx: Tx, postId: string, p: Normalized) {
  await tx.delete(postMedia).where(eq(postMedia.postId, postId));
  await tx.delete(postTargets).where(eq(postTargets.postId, postId)); // i job seguono a cascata
  if (p.mediaIds.length) await tx.insert(postMedia).values(p.mediaIds.map((mediaId, position) => ({ postId, mediaId, position })));
  if (p.targets.length) await tx.insert(postTargets).values(p.targets.map((t) => ({ postId, ...t })));
}

export async function insertPostTx(tx: Tx, actor: Actor, brandId: string, input: PostInput, extra: PostExtra = {}): Promise<string> {
  await requireBrand(tx, actor, brandId);
  const p = await normalize(tx, brandId, input);
  if (extra.planId) {
    const [plan] = await tx.select().from(plans).where(and(eq(plans.id, extra.planId), eq(plans.brandId, brandId)));
    if (!plan) throw notFound("Piano");
  }
  const [row] = await tx.insert(posts).values({
    brandId, title: p.title, body: p.body, format: p.format, scheduledAt: p.scheduledAt,
    planId: extra.planId ?? null, externalRef: extra.externalRef || null,
    createdBy: actor.userId, origin: actor.source === "mcp" ? "mcp" : "ui",
  }).returning({ id: posts.id });
  await writeChildren(tx, row!.id, p);
  await audit(tx, actor, { action: "post.create", entity: "post", entityId: row!.id, brandId });
  return row!.id;
}

export async function createPost(ctx: Ctx, brandId: string, input: PostInput, extra: PostExtra = {}): Promise<PostDetail> {
  await requireBrand(ctx.db, ctx.actor, brandId);
  const id = await ctx.db.transaction((tx) => insertPostTx(tx, ctx.actor, brandId, input, extra));
  return getPost(ctx, id);
}

/** Motivo per cui il contenuto non è modificabile, oppure null. */
export function lockedReason(post: { status: PostStatus; targets: { status: string }[] }): string | null {
  if (post.status === "publishing") return "Il post è in pubblicazione: non è modificabile.";
  if (post.status === "published" || post.status === "partially_published") return "Il post è già stato pubblicato.";
  if (post.targets.some((t) => t.status === "published" || t.status === "needs_check" || t.status === "sending")) {
    return "Alcuni invii potrebbero essere già usciti: verificali prima di modificare.";
  }
  return null;
}

export type UpdateOptions = { expectedVersion?: number };

/** Applica le modifiche. Se il contenuto non cambia non succede nulla. */
export async function updatePostTx(
  tx: Tx, actor: Actor, postId: string, patch: Partial<PostInput> & { planId?: string | null }, opts: UpdateOptions = {},
): Promise<boolean> {
  const { post } = await lockPost(tx, actor, postId);
  if (opts.expectedVersion !== undefined && opts.expectedVersion !== post.version) {
    throw conflict("Il post è stato modificato nel frattempo: ricarica la pagina.");
  }
  const current = (await loadDetails(tx, [post]))[0]!;
  const before: Normalized = {
    title: post.title, body: post.body, format: post.format, scheduledAt: post.scheduledAt,
    mediaIds: current.media.map((m) => m.id),
    targets: current.targets.map((t) => ({ accountId: t.accountId, body: t.body, options: t.options })),
  };
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<PostInput>;
  const next = await normalize(tx, post.brandId, { ...before, ...defined });
  const planChanged = patch.planId !== undefined && patch.planId !== post.planId;
  if (fingerprint(before) === fingerprint(next)) {
    if (planChanged) await tx.update(posts).set({ planId: patch.planId }).where(eq(posts.id, postId));
    return false;
  }
  const reason = lockedReason(current);
  if (reason) throw conflict(reason);

  const status: PostStatus = post.status === "approved" || post.status === "failed" ? "in_review"
    : post.status === "cancelled" ? "draft" : post.status;
  await writeChildren(tx, postId, next);
  await tx.update(posts).set({
    title: next.title, body: next.body, format: next.format, scheduledAt: next.scheduledAt, status,
    version: post.version + 1, approvedVersion: null, approvedBy: null, updatedAt: new Date(),
    ...(planChanged ? { planId: patch.planId } : {}),
  }).where(eq(posts.id, postId));
  await audit(tx, actor, { action: "post.update", entity: "post", entityId: postId, brandId: post.brandId,
    detail: { from: post.status, to: status, version: post.version + 1 } });
  return true;
}

export async function updatePost(ctx: Ctx, postId: string, patch: Partial<PostInput>, opts: UpdateOptions = {}): Promise<PostDetail> {
  await ctx.db.transaction((tx) => updatePostTx(tx, ctx.actor, postId, patch, opts));
  return getPost(ctx, postId);
}

async function removeJobs(tx: Tx, postId: string) {
  await tx.delete(publishJobs).where(inArray(publishJobs.targetId,
    tx.select({ id: postTargets.id }).from(postTargets).where(eq(postTargets.postId, postId))));
}

/** Riporta in revisione post approvati e non ancora partiti (cambio di account o brand). */
export async function revertApprovedPosts(tx: Tx, actor: Actor, postIds: string[], reason: string): Promise<void> {
  for (const id of new Set(postIds)) {
    const [post] = await tx.select().from(posts).where(eq(posts.id, id)).for("update");
    if (!post || post.status !== "approved") continue;
    await removeJobs(tx, id);
    await tx.update(posts).set({ status: "in_review", version: post.version + 1, approvedVersion: null, approvedBy: null, updatedAt: new Date() })
      .where(eq(posts.id, id));
    await audit(tx, actor, { action: "post.revert", entity: "post", entityId: id, brandId: post.brandId, detail: { reason } });
  }
}

export async function submitForReviewTx(tx: Tx, actor: Actor, postId: string): Promise<void> {
  const { post } = await lockPost(tx, actor, postId);
  if (post.status === "in_review") return;
  if (post.status !== "draft" && post.status !== "changes_requested") {
    throw conflict("Solo bozze e post da correggere possono essere inviati in revisione.");
  }
  await tx.update(posts).set({ status: "in_review", updatedAt: new Date() }).where(eq(posts.id, postId));
  await audit(tx, actor, { action: "post.submit", entity: "post", entityId: postId, brandId: post.brandId });
}

export async function submitForReview(ctx: Ctx, postId: string): Promise<void> {
  await ctx.db.transaction((tx) => submitForReviewTx(tx, ctx.actor, postId));
}

export async function requestChanges(ctx: Ctx, postId: string, note: string): Promise<void> {
  requireUi(ctx.actor);
  if (!note.trim()) throw invalid("Scrivi cosa va modificato.");
  await ctx.db.transaction(async (tx) => {
    const { post } = await lockPost(tx, ctx.actor, postId, "approver");
    if (post.status !== "in_review" && post.status !== "approved") throw conflict("Il post non è in revisione.");
    await removeJobs(tx, postId);
    await tx.update(posts).set({ status: "changes_requested", reviewNote: note.trim().slice(0, 2000),
      approvedVersion: null, approvedBy: null, updatedAt: new Date() }).where(eq(posts.id, postId));
    await audit(tx, ctx.actor, { action: "post.request_changes", entity: "post", entityId: postId, brandId: post.brandId, detail: { note } });
  });
}

export async function cancelPost(ctx: Ctx, postId: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const { post } = await lockPost(tx, ctx.actor, postId);
    if (post.status === "cancelled") return;
    const current = (await loadDetails(tx, [post]))[0]!;
    const reason = lockedReason(current);
    if (reason) throw conflict(reason);
    await removeJobs(tx, postId);
    await tx.update(posts).set({ status: "cancelled", approvedVersion: null, approvedBy: null, updatedAt: new Date() })
      .where(eq(posts.id, postId));
    await audit(tx, ctx.actor, { action: "post.cancel", entity: "post", entityId: postId, brandId: post.brandId });
  });
}

/** Approva esattamente la versione vista e crea i job nella stessa transazione. */
export async function approvePost(ctx: Ctx, postId: string, version: number): Promise<void> {
  requireUi(ctx.actor);
  await ctx.db.transaction(async (tx) => {
    const { post, brand } = await lockPost(tx, ctx.actor, postId, "approver");
    if (brand.archived) throw conflict("Il brand è archiviato.");
    if (post.status !== "in_review") throw conflict("Il post non è in revisione.");
    if (post.version !== version) throw conflict("Il post è cambiato dopo che l'hai aperto: ricontrollalo.");
    // Blocca gli account: una modifica concorrente non può sfuggire alla nuova approvazione.
    await tx.select({ id: socialAccounts.id }).from(socialAccounts).where(inArray(socialAccounts.id,
      tx.select({ id: postTargets.accountId }).from(postTargets).where(eq(postTargets.postId, postId)))).for("share");
    const detail = (await loadDetails(tx, [post]))[0]!;
    const issues = await issuesFor(tx, detail);
    if (hasErrors(issues)) {
      throw invalid(issues.filter((i) => i.level === "error").map((i) => i.message).join(" "), issues);
    }
    await tx.update(posts).set({ status: "approved", approvedVersion: version, approvedBy: ctx.actor.userId,
      reviewNote: null, updatedAt: new Date() }).where(eq(posts.id, postId));
    await tx.update(postTargets).set({ status: "pending", error: null, attemptToken: null }).where(eq(postTargets.postId, postId));
    await tx.insert(publishJobs).values(detail.targets.map((t) => ({
      targetId: t.id, runAt: post.scheduledAt!, dueAt: post.scheduledAt!,
    })));
    await audit(tx, ctx.actor, { action: "post.approve", entity: "post", entityId: postId, brandId: post.brandId, detail: { version } });
  });
}

export type ApprovalResult = { postId: string; ok: boolean; error?: string };

export async function approvePosts(ctx: Ctx, items: { postId: string; version: number }[]): Promise<ApprovalResult[]> {
  requireUi(ctx.actor);
  const results: ApprovalResult[] = [];
  for (const { postId, version } of items) {
    try {
      await approvePost(ctx, postId, version);
      results.push({ postId, ok: true });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      results.push({ postId, ok: false, error: error.message });
    }
  }
  return results;
}

// ---------- stato complessivo ----------

export function deriveStatus(targets: { status: string }[]): PostStatus {
  const has = (...s: string[]) => targets.some((t) => s.includes(t.status));
  if (has("pending", "sending", "awaiting_manual")) return "publishing";
  if (targets.every((t) => t.status === "published")) return "published";
  if (has("published")) return "partially_published";
  if (targets.every((t) => t.status === "skipped")) return "cancelled";
  return "failed";
}

/** Da chiamare con il post già bloccato, dopo ogni cambio di stato di un target. */
export async function refreshStatus(tx: Tx, postId: string): Promise<PostStatus> {
  const targets = await tx.select({ status: postTargets.status }).from(postTargets).where(eq(postTargets.postId, postId));
  const status = deriveStatus(targets);
  await tx.update(posts).set({ status, updatedAt: new Date() }).where(eq(posts.id, postId));
  return status;
}

export type { Brand };
